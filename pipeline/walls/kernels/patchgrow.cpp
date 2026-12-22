// Label continuous patches on a cut survey graph. No scoring data.
#include <algorithm>
#include <cmath>
#include <numeric>
#include <vector>
using namespace std;
struct V {
  float x, y, z, h, sx, sy, q, anchor, free;
};
struct Moment {
  double area = 0, seed = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0, mad = 0,
         peak = 0;
};
extern "C" int grow(const V* p, int n, const int* edge, int m,
                    const float* area, const float* opt, float* out) {
  vector<int> parent(n), count(n, 1);
  iota(parent.begin(), parent.end(), 0);
  auto find = [&](int i) {
    while (i != parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  auto usable = [&](int i) { return p[i].q >= opt[0] && p[i].free > .05f; };
  for (int k = 0; k < m; ++k) {
    int i = edge[2 * k], j = edge[2 * k + 1];
    if (i < 0 || i >= n || j < 0 || j >= n) return 1;
    if (!usable(i) || !usable(j)) continue;
    float dx = p[i].x - p[j].x, dy = p[i].y - p[j].y, h = p[i].h - p[j].h;
    float a = p[i].sx * dx + p[i].sy * dy, b = p[j].sx * dx + p[j].sy * dy;
    if (max(abs(h - a), abs(h - b)) > opt[1] + opt[2] * sqrt(dx * dx + dy * dy))
      continue;
    i = find(i);
    j = find(j);
    if (i == j) continue;
    if (count[i] < count[j]) swap(i, j);
    parent[j] = i;
    count[i] += count[j];
  }
  vector<int> row(n, -1);
  vector<Moment> regions;
  for (int i = 0; i < n; i++)
    if (usable(i)) {
      int j = find(i);
      if (row[j] < 0) {
        row[j] = regions.size();
        regions.emplace_back();
      }
      auto& s = regions[row[j]];
      double x = p[i].x - p[j].x, y = p[i].y - p[j].y, weight = area[i];
      s.area += weight;
      if (p[i].anchor > .5f) s.seed += weight;
      s.x += x * weight;
      s.y += y * weight;
      s.xx += x * x * weight;
      s.xy += x * y * weight;
      s.yy += y * y * weight;
      double v = double(p[i].h - p[i].z);
      s.mad += abs(v) * weight;
      s.peak = max(v, s.peak);
    }
  for (auto& s : regions) {
    double t = 1. / s.area, x = s.x * t, y = s.y * t, xx = s.xx * t - x * x,
           yy = s.yy * t - y * y, xy = s.xy * t - x * y;
    s.xx = sqrt(max(0., .5 * (xx + yy - hypot(xx - yy, 2 * xy))));
  }
  for (int i = 0; i < n; ++i)
    if (usable(i)) {
      int j = find(i);
      auto& s = regions[row[j]];
      float* o = out + 5 * i;
      o[0] = s.area;
      o[1] = s.seed;
      o[2] = s.xx;
      o[3] = s.mad / s.area;
      o[4] = s.peak;
    }
  return 0;
}
