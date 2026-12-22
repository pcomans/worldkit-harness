// Bounded robust fit to the shape of each measured grade. Single-height lattice
// cut by solids.
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>
using namespace std;
struct Point {
  float x, y, z, h, sx, sy, q, seed, free;
};
struct Row {
  int a, b, c;
  float u, v, offset, stiff;
};
struct Variable {
  float x, extent, offset, stiff, mass, g, k;
};
static float smooth(float x) {
  x = clamp(x, 0.f, 1.f);
  return x * x * (3 - 2 * x);
}
static float weight(float v, float t) { return t / sqrtf(v * v + t * t); }
extern "C" int adjust_v2(const Point* p, int n, const int* e, int m,
                         const float* d, const float* current, const float* op,
                         const float* initial, float* result, double* info) {
  float radius = op[0], inner = op[1], outer = op[2], taper = op[3],
        shortcost = op[4], longcost = op[5], measured = op[6], curve = op[7],
        contrast = op[8], sensitivity = op[9], weak = op[10],
        iterations = op[11], fraction = op[12], threshold = op[13],
        trustfactor = op[14], micro = op[15], keep = op[16],
        originalFraction = op[17], retention = op[18], measuredFloor = op[19];
  if (radius <= 0 || radius > 1.5f || taper <= 0 || fraction <= 0 ||
      fraction > 1 || sensitivity <= 0 || threshold <= 0 || contrast <= 0)
    return -1;
  vector<array<int, 4>> next(n, {-1, -1, -1, -1});
  auto span = [&](int i, int j) {
    return abs(p[i].x - p[j].x) + abs(p[i].y - p[j].y);
  };
  for (int a = 0; a < m; a++) {
    int i = e[2 * a], j = e[2 * a + 1];
    if (i < 0 || j < 0 || i >= n || j >= n) return -2;
    float x = p[j].x - p[i].x, y = p[j].y - p[i].y;
    if (x * y != 0 || abs(x + y) > 1.0001f || abs(x + y) < .2499f) continue;
    int side = 2 * (x == 0) + (x + y > 0);
    for (int r = 0; r < 2; r++) {
      int& k = next[i][side];
      if (k < 0 || span(i, k) > abs(x + y)) k = j;
      swap(i, j);
      side ^= 1;
    }
  }
  auto neighbor = [&](int i, int side, float range) {
    int j = i;
    for (int k = 0; k < 7; k++) {
      j = next[j][side];
      if (j < 0) return -1;
      if (span(i, j) >= range - .001f) return j;
    }
    return -1;
  };
  auto area = [&](int i) {
    return d[i] <= 1.5f ? .25f : (d[i] <= 6.f ? 1.f : 4.f);
  };
  auto trust = [&](int i) {
    return clamp(p[i].q, 0.f, 1.f) *
           smooth(2.f - abs(current[i] - p[i].h) / threshold);
  };
  vector<int> ids(n);
  vector<Variable> var(1);
  var.reserve(n / 2);
  for (int i = 0; i < n; i++) {
    if (d[i] >= outer || d[i] <= inner || p[i].free <= 0) continue;
    float t = smooth((outer - d[i]) / taper) * smooth((d[i] - inner) / .30f) *
              p[i].free;
    float q = trust(i);
    float limit = radius * t * (q + weak * (1 - q));
    if (limit < .001f) continue;
    ids[i] = int(var.size());
    var.push_back({0.f, limit, current[i] - p[i].h, area(i) * q * measured,
                   area(i) / t, 0.f, 0.f});
  }
  vector<Row> rows;
  rows.reserve(4 * var.size());
  for (int i = 0; i < n; i++)
    for (int axis = 0; axis < 2; axis++)
      for (int scale = micro > 0 ? -1 : 0; scale < 2; scale++) {
        float range = scale < 0 ? .25f : scale ? 1.5f : .5f;
        float coeff = scale < 0 ? micro : scale ? longcost : shortcost;
        if (coeff == 0.f) continue;
        int l = neighbor(i, 2 * axis, range),
            r = neighbor(i, 2 * axis + 1, range);
        if (l < 0 || r < 0) continue;
        int a = ids[l], b = ids[i], c = ids[r];
        if (!(a || b || c)) continue;
        float x = span(l, i), y = span(r, i);
        float u = 2 * y / (x + y), v = 2 * x / (x + y);
        if (scale < 0 && x + y > .751f) continue;
        auto slope = [&](int j) { return axis ? p[j].sy : p[j].sx; };
        float jump = max(abs(current[l] - current[i]) / x,
                         abs(current[r] - current[i]) / y);
        float scaleWeight =
            smooth((contrast * 1.5f - jump) / (.75f * contrast));
        if (scaleWeight < .001f) continue;
        float mass =
            coeff * area(i) * min(1.f, (range * range) / (x * y)) * scaleWeight;
        float delta =
            (current[l] - current[i]) * u + (current[r] - current[i]) * v;
        float q = min(trust(i), min(trust(l), trust(r)));
        mass *= 1.f - trustfactor * (1.f - q);
        if (mass < .000001f) continue;
        float bend = (slope(r) - slope(l)) * x * y / (x + y);
        // Use an observed bend only to retain supported curvature. Never create
        // a new bend from a noisy gradient.
        float hold = clamp(bend, min(delta, 0.f), max(delta, 0.f));
        float offset = delta - curve * q * hold;
        if (keep > 0.f) {
          // A feature already in the observed terrain should not be erased
          // merely to lower roughness. Penalize excessive displacement
          // curvature instead.
          float prev =
              (initial[l] - initial[i]) * u + (initial[r] - initial[i]) * v;
          float restrict = clamp(prev, min(delta, 0.f), max(delta, 0.f));
          float ref = restrict + originalFraction * (prev - restrict);
          float protect = keep * (1.f - q * retention);
          offset = offset * (1.f - protect) + (delta - ref) * protect;
        }
        if (measuredFloor > 0.f) mass *= smooth(q / measuredFloor);
        rows.push_back({a, b, c, u, v, offset, mass});
      }
  vector<array<int, 4>>().swap(next);
  double step = 0., peak = 0., total = 0.;
  for (int k = 0; k < int(iterations); k++) {
    for (Variable& t : var) {
      float w = t.stiff * weight(t.x + t.offset, threshold * .6f);
      t.g = t.mass * t.x + w * (t.x + t.offset);
      t.k = t.mass + w;
    }
    for (const Row& row : rows) {
      Variable &a = var[row.a], &b = var[row.b], &c = var[row.c];
      float z = row.offset + row.u * a.x - 2 * b.x + row.v * c.x;
      float w = row.stiff * weight(z, sensitivity), u = w * z;
      a.g += u * row.u;
      b.g -= 2 * u;
      c.g += u * row.v;
      // Diagonal majorizer for the quadratic surrogate after robust
      // reweighting.
      a.k += 4 * w * row.u;
      b.k += 8 * w;
      c.k += 4 * w * row.v;
    }
    step = peak = total = 0.;
    for (size_t j = 1; j < var.size(); j++) {
      Variable& t = var[j];
      float dx = t.g / t.k;
      float y = clamp(t.x - dx * fraction, -t.extent, t.extent);
      step += abs(t.x - y);
      peak = max(peak, double(abs(t.x - y)));
      total += abs(y);
      t.x = y;
    }
  }
  for (int j = 0; j < n; j++) {
    result[j] = current[j] + var[ids[j]].x;
    if (!isfinite(result[j]) || abs(result[j] - current[j]) > radius + .0001f)
      return -3;
  }
  info[0] = var.size() - 1;
  info[1] = rows.size();
  info[2] = total;
  info[3] = step;
  info[4] = peak;
  return 0;
}
