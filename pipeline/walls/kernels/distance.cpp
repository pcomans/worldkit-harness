#include <algorithm>
#include <cmath>
#include <cstdint>
using namespace std;
extern "C" void nearest(const double* lines, int count, double x0, double y0,
                        double grid, int w, int h, double width, float* dist,
                        int* who, float* side, float* u) {
  for (int i = 0; i < count; i++, lines += 5) {
    const double ax = lines[0], ay = lines[1], bx = lines[2], by = lines[3],
                 dx = bx - ax, dy = by - ay, ll = dx * dx + dy * dy;
    if (ll < 1e-12) continue;
    const double inv = 1.0 / ll, norm = sqrt(inv);
    int imin = max(0, int(ceil((min(ax, bx) - width - x0) / grid - 1e-8))),
        imax = min(w - 1, int(floor((max(ax, bx) + width - x0) / grid + 1e-8)));
    int jmin = max(0, int(ceil((min(ay, by) - width - y0) / grid - 1e-8))),
        jmax = min(h - 1, int(floor((max(ay, by) + width - y0) / grid + 1e-8)));
    for (int j = jmin; j <= jmax; j++)
      for (int k = imin; k <= imax; k++) {
        int at = j * w + k;
        double X = x0 + grid * k - ax, Y = y0 + grid * j - ay;
        double t = clamp((X * dx + Y * dy) * inv, 0.0, 1.0), a = X - dx * t,
               b = Y - dy * t;
        float d2 = a * a + b * b;
        if (d2 <= width * width && d2 < dist[at]) {
          dist[at] = d2;
          who[at] = lines[4];
          side[at] = (dy * X - dx * Y) * norm;
          u[at] = t;
        }
      }
  }
  for (int i = 0; i < w * h; i++) dist[i] = sqrtf(dist[i]);
}
extern "C" void across(const double* lines, int count, double x0, double y0,
                       double grid, int w, int h, int axis, int span,
                       uint8_t* cross) {
  // Only finite-segment intersection. Edge-parallel stencils along a wall are
  // not across it.
  for (int i = 0; i < count; i++, lines += 5) {
    double a = lines[axis], b = lines[axis + 2], lo = axis ? y0 : x0,
           len = b - a;
    if (abs(len) < 1e-9) continue;
    int first = max(0, int(ceil((min(a, b) - lo) / grid - 1e-8))),
        last =
            min((axis ? h : w) - 1, int(floor((max(a, b) - lo) / grid + 1e-8)));
    double base = axis ? x0 : y0;
    for (int j = first; j <= last; j++) {
      double t = (lo + grid * j - a) / len,
             s = (lines[1 - axis] + t * (lines[3 - axis] - lines[1 - axis]) -
                  base) /
                 grid;
      int aa = max(0, int(ceil(s - span - 1e-8))),
          bb = min((axis ? w : h) - 1, int(floor(s + span + 1e-8)));
      for (int k = aa; k <= bb; k++) cross[axis ? j * w + k : k * w + j] = 1;
    }
  }
}
