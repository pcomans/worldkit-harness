// Soil support labelling and gradient-guided screened surface recovery.
// No truth, terrain identity flags or target-specific coordinates.
#include <algorithm>
#include <cmath>
#include <functional>
#include <queue>
#include <utility>
#include <vector>
using namespace std;
struct Vertex {
  float x, y, prior, yhat, sx, sy, quality, anchor, active;
};
struct Link {
  int id;
  float affinity, weight, offset;
};
inline float sq(float v) { return v * v; }
extern "C" int relax(const Vertex* p, int n, const int* pair, int m,
                     const float* options, float* out) {
  float gain = options[0], open_weight = options[1], damping = options[2],
        base = options[3], use_profile = options[4], protect = options[5],
        tilt = options[6];
  int passes = int(options[7]);
  vector<int> offsets(n + 1);
  vector<Link> arcs(2 * m);
  for (int k = 0; k < 2 * m; k++) {
    if (pair[k] < 0 || pair[k] >= n) return 2;
    offsets[pair[k] + 1]++;
  }
  for (int i = 0; i < n; i++) offsets[i + 1] += offsets[i];
  vector<int> h = offsets;
  for (int k = 0; k < m; k++) {
    int i = pair[2 * k], j = pair[2 * k + 1];
    arcs[h[i]++].id = j;
    arcs[h[j]++].id = i;
  }
  vector<unsigned char> seeded(n);
  vector<float> coherence(n), q(n), beta(n), rhs(n), z(n), tmp(n);
#pragma omp parallel for schedule(static)
  for (int i = 0; i < n; i++) {
    float good = 0, den = 0;
    for (int k = offsets[i]; k < offsets[i + 1]; k++) {
      Link& a = arcs[k];
      int j = a.id;
      float x = p[j].x - p[i].x, y = p[j].y - p[i].y, L = sqrt(x * x + y * y);
      float delta = p[j].yhat - p[i].yhat;
      float ax = p[i].sx * x + p[i].sy * y, bx = p[j].sx * x + p[j].sy * y;
      float error = max(abs(delta - ax), abs(delta - bx));
      float neighborhood = p[j].quality * min(1.f, p[j].active * 2.f);
      a.affinity = error < .095f + .13f * L && p[j].quality > .35f &&
                   p[i].quality > .35f && p[i].active > .03f &&
                   p[j].active > .03f;
      good += neighborhood / (1 + sq(error / (.12f + .18f * L)));
      den += .38f + .62f * neighborhood;
      a.weight = .25f / max(.12f, L);
    }
    coherence[i] = good / max(.5f, den);
  }
  // Trust reaches at most 16 m along the ground from the point that earned it.
  const float far = 16.f;
  vector<float> gone(n, far + 1.f);
  priority_queue<std::pair<float, int>, vector<std::pair<float, int>>, greater<>> wave;
  for (int i = 0; i < n; i++)
    if (p[i].anchor > .5f && p[i].quality > .35f && p[i].active > .1f) {
      gone[i] = 0;
      wave.push({0.f, i});
    }
  while (!wave.empty()) {
    auto [at, i] = wave.top();
    wave.pop();
    if (at > gone[i]) continue;
    seeded[i] = 1;
    for (int k = offsets[i]; k < offsets[i + 1]; k++) {
      auto& a = arcs[k];
      float x = p[a.id].x - p[i].x, y = p[a.id].y - p[i].y, to = at + sqrt(x * x + y * y);
      if (a.affinity && to <= far && to < gone[a.id]) {
        gone[a.id] = to;
        wave.push({to, a.id});
      }
    }
  }
#pragma omp parallel for schedule(static)
  for (int i = 0; i < n; i++) {
    float c = clamp((coherence[i] - .12f) / .42f, 0.f, 1.f);
    float e = seeded[i] ? 1.f : open_weight;
    float f =
        seeded[i] ? (1 - .2f * protect * (1 - c)) : (1 - protect * (1 - c));
    float a = e * p[i].quality * f;
    q[i] = a;
    z[i] = p[i].prior + (p[i].yhat - p[i].prior) * a * p[i].active;
  }
#pragma omp parallel for schedule(static)
  for (int i = 0; i < n; i++) {
    if (p[i].active <= 0) {
      rhs[i] = p[i].prior;
      beta[i] = 1;
      continue;
    }
    float c = q[i], d = base * (1 - c) + .001f;
    float tether = d + (1.f - p[i].active) * (.5f + gain);
    float sum = tether * p[i].prior + c * p[i].yhat;
    float norm = tether + c;
    for (int k = offsets[i]; k < offsets[i + 1]; k++) {
      auto& a = arcs[k];
      int j = a.id;
      float x = p[i].x - p[j].x, y = p[i].y - p[j].y;
      float v = q[j];
      float g = p[i].prior - p[j].prior;
      float d0 = p[i].sx * x + p[i].sy * y, d1 = p[j].sx * x + p[j].sy * y;
      float close = min(c, v), g0 = (c * d0 + v * d1) / max(.001f, c + v);
      float trust = clamp((c + v) * .86f, 0.f, 1.f);
      float hint = (1 - use_profile * trust) * g + use_profile * trust * g0;
      float zstep = abs(p[i].yhat - p[j].yhat - g0);
      // Keep observed grade changes. Preserve prior relief when no observation
      // is reliable.
      float breakweight =
          (damping > 0) ? 1 - close * (1 - 1 / (1 + sq(zstep / damping))) : 1;
      // A tangent observed on one level gives no information about a
      // disconnected level. Only propagate it through a steep prior step when
      // both sides independently support the same patch.
      bool distinct = abs(g) > .45f + 1.2f * sqrt(x * x + y * y);
      bool separate = distinct && (close < .45f || zstep > .20f);
      float w = separate ? 0.f : gain * a.weight * breakweight;
      a.offset = tilt * hint;
      a.weight = w;
      norm += w;
      sum += w * a.offset;
    }
    beta[i] = 1.f / norm;
    rhs[i] = sum;
  }
#pragma omp parallel
  {
    for (int r = 0; r < passes; r++) {
#pragma omp for schedule(static)
      for (int i = 0; i < n; i++) {
        if (p[i].active <= 0) {
          tmp[i] = p[i].prior;
          continue;
        }
        float t = rhs[i];
        for (int k = offsets[i]; k < offsets[i + 1]; k++)
          t += arcs[k].weight * z[arcs[k].id];
        tmp[i] = .83f * t * beta[i] + .17f * z[i];
      }
#pragma omp single
      {
        z.swap(tmp);
      }
    }
  }
  for (int i = 0; i < n; i++) {
    out[3 * i] = z[i];
    out[3 * i + 1] = float(seeded[i]);
    out[3 * i + 2] = coherence[i];
    if (!isfinite(z[i])) return 3;
  }
  return 0;
}
