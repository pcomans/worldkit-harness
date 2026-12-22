#include <algorithm>
#include <cmath>
#include <vector>
using namespace std;
// Query vertically at arbitrary actual wall-side locations. No triangle
// selection by reference.
extern "C" int query_contact(const double* land, int nt, const double* objects,
                             int ns, const double* q, int n, double* out) {
  if (!n) return 0;
  double lx = q[0], ly = q[1], hx = lx, hy = ly;
  for (int i = 0; i < n; i++) {
    lx = min(lx, q[3 * i]);
    hx = max(hx, q[3 * i]);
    ly = min(ly, q[3 * i + 1]);
    hy = max(hy, q[3 * i + 1]);
  }
  int width = 1 + int(floor(hx - lx)), height = 1 + int(floor(hy - ly));
  if (width > 250 || height > 250) return 1;
  vector<int> heads(width * height, -1), next(n);
  for (int i = 0; i < n; i++) {
    int j = int(q[3 * i] - lx) + int(q[3 * i + 1] - ly) * width;
    next[i] = heads[j];
    heads[j] = i;
  }
  auto scan = [&](const double* data, int count, int stride) {
    for (int i = 0; i < count; i++) {
      const double *a = data + i * 3 * stride, *b = a + stride, *c = b + stride;
      int x0 = max(0, int(floor(min({a[0], b[0], c[0]}) - lx - 1e-7))),
          x1 = min(width - 1, int(floor(max({a[0], b[0], c[0]}) - lx + 1e-7)));
      int y0 = max(0, int(floor(min({a[1], b[1], c[1]}) - ly - 1e-7))),
          y1 = min(height - 1, int(floor(max({a[1], b[1], c[1]}) - ly + 1e-7)));
      if (x0 > x1 || y0 > y1) continue;
      double ax = b[0] - a[0], ay = b[1] - a[1], bx = c[0] - a[0],
             by = c[1] - a[1], det = ax * by - ay * bx;
      if (abs(det) < 1e-13) continue;
      for (int y = y0; y <= y1; y++)
        for (int x = x0; x <= x1; x++) {
          for (int j = heads[x + width * y]; j >= 0; j = next[j]) {
            double dx = q[3 * j] - a[0], dy = q[3 * j + 1] - a[1];
            double u = (dx * by - dy * bx) / det, v = (dy * ax - dx * ay) / det;
            if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
            double z = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
            double* p = out + 3 * j;
            if (stride == 3) p[0] = fmax(p[0], z);
            // The solid beneath the base can support a wall even if the base is
            // embedded into the roof.
            double lo = stride == 3
                            ? -1.e8
                            : a[3] + u * (b[3] - a[3]) + v * (c[3] - a[3]);
            if (lo <= q[3 * j + 2] + .02) p[1] = fmax(p[1], z);
            // Independently include solid obstructions intersecting the lower
            // 20 cm of the wall.
            if (lo <= q[3 * j + 2] + .20) p[2] = fmax(p[2], z);
          }
        }
    }
  };
  scan(land, nt, 3);
  scan(objects, ns, 4);
  return 0;
}
