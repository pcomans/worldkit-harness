#include <algorithm>
#include <cmath>
#include <vector>
using namespace std;
struct Hit {
  double x, y, z, w;
  bool ground;
};
static inline void project(const vector<Hit>& all, vector<double>& z,
                           double radius, bool only, float* out) {
  z.clear();
  int n = 0;
  for (const auto& p : all)
    if (!only || p.ground) {
      z.push_back(p.z);
      ++n;
    }
  out[0] = n;
  if (n < 5) return;
  nth_element(z.begin(), z.begin() + n / 2, z.end());
  double h = z[n / 2], a = 0, b = 0, sigma = 0;
  for (int pass = 0; pass < 4; pass++) {
    double S = 0, X = 0, Y = 0, Z = 0, XX = 0, XY = 0, YY = 0, XZ = 0, YZ = 0;
    double tolerance = pass == 0 ? .19 : (pass == 1 ? .105 : .062);
    for (const auto& p : all) {
      if (only && !p.ground) continue;
      double e = (p.z - (h + a * p.x + b * p.y)) / tolerance;
      double w = p.w / (1. + e * e), wx = w * p.x, wy = w * p.y;
      S += w;
      X += wx;
      Y += wy;
      Z += w * p.z;
      XX += wx * p.x;
      XY += wx * p.y;
      YY += wy * p.y;
      XZ += wx * p.z;
      YZ += wy * p.z;
    }
    if (S < 2.) return;
    double mx = X / S, my = Y / S, mz = Z / S;
    double xx = XX / S - mx * mx, yy = YY / S - my * my, xy = XY / S - mx * my,
           xz = XZ / S - mx * mz, yz = YZ / S - my * mz;
    sigma = .5 * (xx + yy - hypot(xx - yy, 2 * xy));
    if (sigma < .0001 * radius * radius) return;
    double det = xx * yy - xy * xy;
    a = (yy * xz - xy * yz) / det;
    b = (xx * yz - xy * xz) / det;
    h = mz - a * mx - b * my;
    if (a * a + b * b > 16.) return;
  }
  double r = 0;
  for (const auto& p : all)
    if (!only || p.ground) r += min(.33, abs(a * p.x + b * p.y + h - p.z));
  out[1] = h;
  out[2] = a;
  out[3] = b;
  out[4] = r / n;
  out[5] = sqrt(sigma) / radius;
}
extern "C" int panels(const int* cloud, int n, const double* at, int k,
                      float* out) {
  // Inputs are the exact survey centimetres, indexed at half-metre pitch.
  // Negative identifier = non-ground.
  const int m = 3000;
  vector<int> heads(m * m, -1), next(n);
  for (int i = 0; i < n; i++) {
    int x = (cloud[4 * i] + 75000) / 50, y = (cloud[4 * i + 1] + 75000) / 50;
    if (x < 0 || y < 0 || x >= m || y >= m) return 1;
    int a = x + m * y;
    next[i] = heads[a];
    heads[a] = i;
  }
#pragma omp parallel
  {
    vector<Hit> all;
    vector<double> z;
#pragma omp for schedule(dynamic, 256)
    for (int i = 0; i < k; i++) {
      double x = at[3 * i], y = at[3 * i + 1], r = at[3 * i + 2];
      all.clear();
      int x0 = max(0, int(floor(2 * (x - r))) + 1500),
          x1 = min(m - 1, int(floor(2 * (x + r))) + 1500);
      int y0 = max(0, int(floor(2 * (y - r))) + 1500),
          y1 = min(m - 1, int(floor(2 * (y + r))) + 1500);
      int ng = 0;
      for (int iy = y0; iy <= y1; iy++)
        for (int ix = x0; ix <= x1; ix++)
          for (int j = heads[ix + m * iy]; j >= 0; j = next[j]) {
            const int* p = cloud + 4 * j;
            double dx = p[0] * .01 - x, dy = p[1] * .01 - y,
                   d = dx * dx + dy * dy;
            if (d > r * r) continue;
            all.push_back(
                {dx, dy, p[2] * .01, 1. - .65 * d / (r * r), p[3] > 0});
            ng += p[3] > 0;
          }
      auto f = out + i * 12;
      project(all, z, r, false, f);
      if (ng == (int)all.size())
        copy(f, f + 6, f + 6);
      else
        project(all, z, r, true, f + 6);
    }
  }
  return 0;
}
