// Estimate the geometrical cost of switching an entire surface, relative to a
// conservative support. Distances are in metres. The wider terrain has
// one-metre sampling beyond the denser interior.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <unordered_map>
#include <vector>
using namespace std;
struct V {
  float x, y, z, h, sx, sy, q, anchor, allow;
};
static inline long long key(int x, int y) {
  return (x + 500000) * 1000003LL + (500000 + y);
}
extern "C" int cost(const V* p, int n, const float* d, const float* x,
                    const float* y, const int* g, int m, double* out,
                    float* vertex) {
  unordered_map<long long, int> grid;
  grid.reserve(n / 2);
  vector<int> centers;
  for (int i = 0; i < n; i++) {
    int a = int(round(2 * p[i].x)), b = int(round(2 * p[i].y));
    if (abs(2 * p[i].x - a) < 1.e-5 && abs(2 * p[i].y - b) < 1.e-5) {
      grid[key(a, b)] = i;
      centers.push_back(i);
    }
    if (g[i] < 0) continue;
    if (g[i] >= m) return 1;
    double* o = out + 16 * g[i];
    double w = d[i] <= 1.5 ? .0625 : (d[i] <= 6 ? .25 : 1.);
    double q = clamp(p[i].q, 0.f, 1.f);
    double dv = abs(y[i] - x[i]);
    double gain = abs(x[i] - p[i].h) - abs(y[i] - p[i].h);
    o[0] += w;
    o[1] += w * q * gain;
    o[2] += w * (1 - q) * dv;
    o[3] += w * dv;
    if (d[i] < 3. && dv > .09) o[10] += w;
    if (d[i] <= 6.)
      o[13] += w * q * gain;
    else
      o[14] += w * q * gain;
    if (d[i] > 16.5) o[15] += w * dv;
  }
  auto lookup = [&](int a, int b) {
    auto k = grid.find(key(a, b));
    return k == grid.end() ? -1 : k->second;
  };
  for (int i : centers) {
    int cx = int(round(2 * p[i].x)), cy = int(round(2 * p[i].y));
    for (int axis = 0; axis < 2; axis++)
      for (int scale = 0; scale < 2; scale++) {
        int r = scale ? 3 : 1;
        int dx = axis ? 0 : r, dy = axis ? r : 0;
        int a = lookup(cx - dx, cy - dy), b = lookup(cx + dx, cy + dy);
        double w = .125;
        if (a < 0 || b < 0) {
          // Estimate the 0.5 and 1.5 m curvatures of the coarser patch from 1
          // and 2 m.
          if ((cx & 1) || (cy & 1)) continue;
          r = scale ? 4 : 2;
          dx = axis ? 0 : r;
          dy = axis ? r : 0;
          a = lookup(cx - dx, cy - dy);
          b = lookup(cx + dx, cy + dy);
          if (a < 0 || b < 0) continue;
          w = .5 * (scale ? .625 : .25);
        }
        if (g[a] < 0 && g[b] < 0 && g[i] < 0) continue;
        // The wall crossing has no smoothness constraint. Protect inferred
        // steps only if both sides have observed support for a sharp jump.
        float q = min(p[i].q, min(p[a].q, p[b].q));
        float slope = axis ? p[b].sy - p[a].sy : p[b].sx - p[a].sx;
        float gap = max(abs(p[i].h - p[a].h), abs(p[i].h - p[b].h));
        float cross = max(abs(x[a] - x[i]), abs(x[b] - x[i]));
        if (q > .48f && gap > .45f * r && cross > .35f * r) continue;
        double expected = .25 * r * slope * q;
        if (vertex) {
          double error = double(x[a]) + double(x[b]) - 2. * x[i] - expected;
          double final = double(y[a]) + double(y[b]) - 2. * y[i] - expected;
          double delta = w * (abs(final) - abs(error));
          int offset = (scale + (d[i] > 6 ? 2 : 0));
          vertex[4 * i + offset] += .5 * delta;
          vertex[4 * a + offset] += .25 * delta;
          vertex[4 * b + offset] += .25 * delta;
        }
        int ids[3] = {g[a], g[i], g[b]};
        for (int j = 0; j < 3; j++) {
          int t = ids[j];
          if (t < 0 || (j && ids[0] == t) || (j == 2 && ids[1] == t)) continue;
          auto delta = [&](int u) {
            return g[u] == t ? double(y[u] - x[u]) : 0.;
          };
          double effect = delta(a) + delta(b) - 2. * delta(i);
          double error = double(x[a]) + double(x[b]) - 2. * x[i] - expected;
          double loss = abs(error + effect) - abs(error);
          double* o = out + 16 * t;
          o[4 + scale] += w * loss;
          o[6 + scale] += w * max(0., loss);
          if (d[i] > 6) o[8 + scale] += w * loss;
          if (q < .3) o[11 + scale] += w * max(0., loss);
        }
      }
  }
  return 0;
}
