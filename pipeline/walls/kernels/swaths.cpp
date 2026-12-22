#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
using namespace std;
extern "C" void scan(const int* pts, const int64_t* offsets,
                     const double* stations, int n, double half, int* out) {
  vector<int> all[91], ground[91];
  for (int i = 0; i < n; i++) {
    auto m = stations + i * 4;
    double x = m[0], y = m[1], u = m[2], v = m[3];
    double dx = abs(u) * half + abs(v) * 4.55,
           dy = abs(v) * half + abs(u) * 4.55;
    int x0 = max(0, int(floor((x - dx) * .1)) + 75),
        x1 = min(149, int(floor((x + dx) * .1)) + 75);
    int y0 = max(0, int(floor((y - dy) * .1)) + 75),
        y1 = min(149, int(floor((y + dy) * .1)) + 75);
    for (int j = y0; j <= y1; j++) {
      for (int64_t id = offsets[150 * j + x0]; id < offsets[150 * j + x1 + 1];
           id++) {
        auto p = pts + 4 * id;
        double a = p[0] * .01 - x, b = p[1] * .01 - y;
        if (abs(u * a + v * b) > half) continue;
        int key = 45 + int(round((v * a - u * b) * 10.));
        if (key >= 0 && key < 91) {
          all[key].push_back(p[2]);
          if (p[3] > 0) ground[key].push_back(p[2]);
        }
      }
    }
    for (int k = 0; k < 91; k++) {
      auto &a = all[k], &g = ground[k];
      auto d = out + (i * 91 + k) * 9;
      d[0] = a.size();
      d[1] = g.size();
      if (!a.empty()) {
        sort(a.begin(), a.end());
        d[2] = a[0];
        d[3] = a[a.size() / 5];
        d[4] = a[a.size() / 2];
        d[5] = a[(a.size() * 4) / 5];
        d[6] = a.back();
        a.clear();
      }
      if (!g.empty()) {
        sort(g.begin(), g.end());
        d[7] = g[g.size() / 5];
        d[8] = g[g.size() / 2];
        g.clear();
      }
    }
  }
}
