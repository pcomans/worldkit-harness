#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>
using namespace std;
struct Ray {
  double s, d, z;
  bool g;
};
struct Mode {
  double height, wt;
};
static inline double sqr(double x) { return x * x; }
extern "C" void ridges(const int* cloud, const int64_t* offsets,
                       const double* pose, int n, int modes, float* output) {
#pragma omp parallel
  {
    vector<Ray> points, main;
    vector<Mode> candidates;
#pragma omp for schedule(dynamic, 256)
    for (int i = 0; i < n; i++) {
      auto src = pose + i * 4;
      double x = src[0], y = src[1], u = src[2], v = src[3];
      points.clear();
      main.clear();
      candidates.clear();
      int x0 = max(0, int(floor((x - 2.3) * .10)) + 75),
          x1 = min(149, int(floor((x + 2.3) * .10)) + 75);
      int y0 = max(0, int(floor((y - 2.3) * .10)) + 75),
          y1 = min(149, int(floor((y + 2.3) * .10)) + 75);
      for (int j = y0; j <= y1; j++) {
        for (int64_t id = offsets[150 * j + x0]; id < offsets[150 * j + x1 + 1];
             id++) {
          auto p = cloud + 4 * id;
          double ax = .01 * p[0] - x, ay = .01 * p[1] - y;
          double s = u * ax + v * ay, d = v * ax - u * ay;
          if (abs(s) > .68 || abs(d) > 1.8) continue;
          Ray a{s, d, p[2] * .01, p[3] > 0};
          points.push_back(a);
          if (abs(d) <= .33) main.push_back(a);
        }
      }
      if (main.size() < 3) continue;
      sort(main.begin(), main.end(), [](auto a, auto b) { return a.z < b.z; });
      int count = 0, L = 0, R = 0;
      double w = 0, yw = 0;
      auto prior = [](Ray r) {
        return 1. / (1. + sqr(r.d / .16) + sqr(r.s / .65));
      };
      for (auto p : main) {
        while (R < int(main.size()) && main[R].z <= p.z + .075) {
          double t = prior(main[R]);
          w += t;
          yw += t * main[R].z;
          R++;
        }
        while (L < R && main[L].z < p.z - .075) {
          double t = prior(main[L]);
          w -= t;
          yw -= t * main[L].z;
          L++;
        }
        if (R - L >= 3 && w > 1.1) candidates.push_back({yw / w, w});
      }
      sort(candidates.begin(), candidates.end(),
           [](auto a, auto b) { return a.wt > b.wt; });
      for (auto q : candidates) {
        if (count == modes) break;
        auto base = output + i * modes * 22;
        auto out = base + count * 22;
        bool dup = false;
        for (int j = 0; j < count; j++)
          dup |= abs(q.height - base[j * 22]) < .145;
        if (dup) continue;
        double h = q.height, slope = 0;
        for (int iter = 0; iter < 4; iter++) {
          double s = 0, t = 0, tt = 0, ty = 0, z = 0;
          for (auto& p : main) {
            double e = (p.z - h - p.s * slope) / (iter ? .053 : .090);
            if (abs(e) > 2.05) continue;
            double w = prior(p) / (1 + e * e);
            s += w;
            t += w * p.s;
            tt += w * p.s * p.s;
            ty += w * p.s * p.z;
            z += w * p.z;
          }
          if (s < .1) break;
          slope =
              clamp((ty - t * z / s) / (tt - t * t / s + .001 * s), -.6, .6);
          h = (z - t * slope) / s;
        }
        if (abs(h - q.height) > .18) continue;
        double a[41] = {}, b[41] = {}, red[41] = {};
        double high[2] = {}, low[2] = {}, eq[2] = {}, den[2] = {};
        double all = 0, near = 0, weight = 0, higher = 0, lower = 0, mad = 0,
               minh = 1., maxh = -1., flat = 0;
        for (auto& p : points) {
          double e = p.z - h - p.s * slope;
          int stamp = int(round(p.d / .05)) + 20;
          double hit = clamp((.122 - abs(e)) / .065, 0., 1.);
          if (stamp >= 0 && stamp < 41) {
            a[stamp] += hit;
            b[stamp] += 1.;
            red[stamp] += e < -.14;
          }
          int dir = p.d >= 0;
          if (abs(p.d) >= .4 && abs(p.d) <= 1.6) {
            high[dir] += e > .20;
            low[dir] += e < -.20;
            eq[dir] += hit;
            den[dir] += 1.;
          }
          if (abs(p.d) < .34) {
            double t = prior(p);
            weight += t * hit;
            all += t;
            higher += t * (e > .18);
            lower += t * (e < -.18);
            mad += t * hit * abs(e);
            if (hit > .5) {
              minh = min(minh, p.s);
              maxh = max(maxh, p.s);
              near++;
              flat += p.g;
            }
          }
        }
        double width = 0, mid = 0, spread = 0, peak = 0, margin = 0;
        int best = 20;
        for (int j = 12; j <= 28; j++) {
          double ratio = a[j] / max(1., b[j]);
          ratio /= 1. + sqr((j - 20) * .17);
          if (ratio > peak) {
            peak = ratio;
            best = j;
          }
        }
        // Stop at a sustained gap. Include coverage at the two partly mixed
        // edges.
        int l = best, r = best;
        while (l > 0 && (a[l - 1] > .4 || (l > 1 && a[l - 2] > .4))) l--;
        while (r < 40 && (a[r + 1] > .4 || (r < 39 && a[r + 2] > .4))) r++;
        for (int j = l; j <= r; j++) {
          double ratio = a[j] / max(1., b[j]);
          if (b[j] == 0 && j > l && j < r)
            ratio = (a[j - 1] + a[j + 1]) / max(1., b[j - 1] + b[j + 1]);
          double s = (j - 20) * .05;
          width += .05 * ratio;
          mid += s * .05 * ratio;
          spread += s * s * .05 * ratio;
        }
        if (weight < .5 || width < .015) continue;
        mid /= width;
        spread = sqrt(max(0., spread / width - mid * mid));
        out[0] = h;
        out[1] = slope;
        out[2] = width;
        out[3] = mid;
        out[4] = spread;
        out[5] = weight / all;
        out[6] = higher / all;
        out[7] = lower / all;
        out[8] = mad / weight;
        out[9] = max(0., maxh - minh);
        out[10] = near;
        out[11] = flat / max(near, 1.);
        out[12] = peak;
        out[13] = main.size();
        for (int side : {0, 1}) {
          out[14 + side] = low[side] / max(1., den[side]);
          out[16 + side] = high[side] / max(1., den[side]);
          out[18 + side] = eq[side] / max(1., den[side]);
          out[20 + side] = den[side];
        }
        count++;
      }
    }
  }
}
extern "C" void messages(const double* y, const double* g, const double* costs,
                         int n, int m, const int* edges, const double* lambda,
                         int L, int steps, double* answer) {
  vector<double> feed(2 * L * m), current(n * m);
  for (int step = 0; step <= steps; step++) {
    copy(costs, costs + n * m, current.data());
    // edge 2k is a directed message from the first station to the second.
    for (int k = 0; k < 2 * L; k++) {
      int b = edges[k ^ 1] / 2;
      for (int t = 0; t < m; t++) current[b * m + t] += feed[k * m + t];
    }
    if (step == steps) break;
#pragma omp parallel for schedule(static)
    for (int k = 0; k < 2 * L; k++) {
      int e = edges[k], f = edges[k ^ 1], u = e / 2, v = f / 2;
      double da = (e & 1) ? 1. : -1., db = (f & 1) ? 1. : -1.;
      double opt[32], least = 1.e20;
      for (int j = 0; j < m; j++) {
        int b = v * m + j;
        double z = y[b] + db * g[b], w = 1.e20;
        for (int i = 0; i < m; i++) {
          int a = u * m + i;
          double d = abs(y[a] + da * g[a] - z),
                 penalty =
                     lambda[k / 2] * min(1., d * d / (d * d + .145 * .145));
          // Subtract the incoming message to avoid immediate backtracking.
          w = min(w, current[a] + penalty - feed[(k ^ 1) * m + i]);
        }
        opt[j] = w;
        least = min(least, w);
      }
      // Each k reads its reverse above. Delay the writes by storing in a second
      // buffer.
      for (int j = 0; j < m; j++) answer[k * m + j] = opt[j] - least;
    }
    for (int k = 0; k < 2 * L * m; k++)
      feed[k] = .24 * feed[k] + .76 * answer[k];
  }
  copy(current.begin(), current.end(), answer);
}
