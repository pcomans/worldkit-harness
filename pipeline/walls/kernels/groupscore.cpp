// Independent agreement of proposed ground geometry with observed planes and
// slopes.
#include <algorithm>
#include <cmath>
#include <numeric>
#include <unordered_map>
#include <vector>
using namespace std;
struct Point {
  float x, y, z, h, sx, sy, q, seed, active;
};
static inline long long key(int x, int y) {
  return (x + 500000) * 1000003LL + y + 500000;
}
static inline double sq(double v) { return v * v; }
extern "C" int group_score(const Point* p, int n, const int* edge, int m,
                           const float* dist, const float* a, const float* b,
                           float threshold, int* group, double* out,
                           int limit) {
  vector<int> par(n), count(n, 1);
  iota(par.begin(), par.end(), 0);
  auto find = [&](int i) {
    while (i != par[i]) {
      par[i] = par[par[i]];
      i = par[i];
    }
    return i;
  };
  auto active = [&](int i) { return abs(b[i] - a[i]) > threshold; };
  for (int k = 0; k < m; k++) {
    int i = edge[2 * k], j = edge[2 * k + 1];
    if (i < 0 || j < 0 || i >= n || j >= n) return -2;
    if (!active(i) || !active(j)) continue;
    if ((b[i] - a[i]) * (b[j] - a[j]) < 0 &&
        abs(b[i] - a[i]) + abs(b[j] - a[j]) > .15)
      continue;
    i = find(i);
    j = find(j);
    if (i == j) continue;
    if (count[j] > count[i]) swap(i, j);
    count[i] += count[j];
    par[j] = i;
  }
  vector<int> label(n, -1), centers;
  int size = 0;
  unordered_map<long long, int> grid;
  grid.reserve(n / 2);
  for (int i = 0; i < n; ++i) {
    int x = int(round(p[i].x * 2)), y = int(round(p[i].y * 2));
    if (abs(x - p[i].x * 2) < .01f && abs(y - p[i].y * 2) < .01f) {
      grid[key(x, y)] = i;
      centers.push_back(i);
    }
    if (!active(i)) {
      group[i] = -1;
      continue;
    }
    int j = find(i);
    if (label[j] < 0) label[j] = size++;
    if (size > limit) return -1;
    int id = group[i] = label[j];
    double* o = out + id * 9;
    float w = dist[i] <= 1.50f ? .0625f : .25f;
    float q = clamp(p[i].q, 0.f, 1.f);
    o[0] += w;
    o[1] += w * q * (abs(a[i] - p[i].h) - abs(b[i] - p[i].h));
    o[2] += w * (1.f - q) * abs(b[i] - a[i]);
    o[3] += w * abs(b[i] - a[i]);
    o[8] += w * p[i].seed;
  }
  auto lookup = [&](int x, int y) {
    auto f = grid.find(key(x, y));
    return f == grid.end() ? -1 : f->second;
  };
  for (int i : centers) {
    int x = int(round(2 * p[i].x)), y = int(round(2 * p[i].y));
    for (int r : {1, 3})
      for (int axis : {0, 1}) {
        int dx = axis ? 0 : r, dy = axis ? r : 0;
        int l = lookup(x - dx, y - dy), h = lookup(x + dx, y + dy);
        if (l < 0 || h < 0) continue;
        if (group[l] < 0 && group[i] < 0 && group[h] < 0) continue;
        float span = .5f * r;
        auto slope = [&](int j) { return axis ? p[j].sy : p[j].sx; };
        float q = min(p[i].q, min(p[h].q, p[l].q));
        // A strong observed change interrupts the smooth profile. Avoid using a
        // noisy height derivative as a label.
        float gap = max(abs(p[h].h - p[i].h), abs(p[i].h - p[l].h));
        if (q > .35f && gap > .52f * r) continue;
        float expected = .5f * span * (slope(h) - slope(l)) * q;
        float prior = a[h] + a[l] - 2.f * a[i] - expected;
        int assigned[3] = {group[l], group[i], group[h]};
        for (int j = 0; j < 3; j++) {
          int id = assigned[j];
          if (id < 0 || (j && id == assigned[0]) ||
              (j == 2 && id == assigned[1]))
            continue;
          auto delta = [&](int k) {
            return group[k] == id ? b[k] - a[k] : 0.f;
          };
          double damage =
              abs(prior + delta(h) + delta(l) - 2.f * delta(i)) - abs(prior);
          double* o = out + id * 9;
          o[r == 1 ? 4 : 5] += .125 * damage;
          o[r == 1 ? 6 : 7] += .125 * max(0., damage);
        }
      }
  }
  return size;
}
