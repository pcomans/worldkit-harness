// Primal-dual method for a bounded displacement with L1 penalty on changes in
// slope. Observations, cut graph and two survey-derived estimates only. Heights
// in metres.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <vector>
using namespace std;
struct V {
  float x, y, z, h, sx, sy, q, seed, free;
};
struct Edge {
  int a, i, b;
  float left, right, offset, cap, p, sigma;
};
struct Node {
  float x, y, gradient, lo, hi, gain, mass, tau;
};
static inline float sq(float x) { return x * x; }
extern "C" int trend_with_gap(const V* p, int n, const int* e, int m,
                              const float* d, const float* x, const float* y,
                              const float* o, float* out, double* info) {
  // Previous proposal is x. We solve for the signed offset towards y. No site
  // weights.
  float sh = o[0], lg = o[1], prior = o[2], unknown = o[3], far = o[4],
        minmove = o[5], step = o[6], quadratic = o[7], confidence = o[8];
  int steps = int(o[9]);
  const float fine = o[10];
  vector<array<int, 4>> adjacent(n, {-1, -1, -1, -1});
  auto span = [&](int i, int j) {
    return abs(p[j].x - p[i].x) + abs(p[j].y - p[i].y);
  };
  for (int k = 0; k < m; k++) {
    int i = e[2 * k], j = e[2 * k + 1];
    if (i < 0 || j < 0 || i >= n || j >= n) return -1;
    float dx = p[j].x - p[i].x, dy = p[j].y - p[i].y;
    if (dx * dy != 0 || abs(dx + dy) > 1.001f || abs(dx + dy) < .24f) continue;
    int a = (dx == 0 ? 2 : 0) + (dx + dy > 0 ? 1 : 0);
    for (int z = 0; z < 2; z++) {
      int& b = adjacent[i][a];
      if (b < 0 || span(i, b) > abs(dx + dy)) b = j;
      swap(i, j);
      a ^= 1;
    }
  }
  auto lookup = [&](int i, int dir, float r) {
    int j = i;
    for (int k = 0; k < 7; k++) {
      j = adjacent[j][dir];
      if (j < 0) return -1;
      if (span(i, j) >= r - .00001f) return j;
    }
    return -1;
  };
  auto area = [&](int i) {
    return d[i] <= 1.5f ? .25f : (d[i] <= 6.f ? 1.f : 4.f);
  };
  // The sentinel at slot zero is fixed. Every stencil includes fixed terms.
  vector<int> ids(n);
  vector<Node> nodes;
  nodes.emplace_back();
  int count = 0;
  for (int i = 0; i < n; i++) {
    float delta = y[i] - x[i];
    if (abs(delta) < minmove || p[i].free <= 0.f) continue;
    float q = clamp(p[i].q, 0.f, 1.f);
    float fit =
        (abs(p[i].h - x[i]) - abs(p[i].h - y[i])) / max(1.e-6f, abs(delta));
    float benefit = (q * fit - unknown * (1.f - q)) * (d[i] <= 6 ? 1.f : far);
    // Signed coefficient, weighted by the represented ground area.
    float weight = area(i);
    float gain = weight * benefit * (delta > 0 ? 1.f : -1.f);
    float mass = weight * quadratic / max(.2f, abs(delta));
    ids[i] = ++count;
    nodes.push_back(
        {0.f, 0.f, 0.f, min(0.f, delta), max(0.f, delta), gain, mass, 0.f});
  }
  vector<Edge> rows;
  rows.reserve(4 * count);
  for (int i = 0; i < n; i++) {
    for (int axis = 0; axis < 2; axis++) {
      // At 25 cm, both original radii skip the opposite parity of the grid.
      // Add only the immediate uncut triples. Do not double the existing
      // penalty at resolution changes or on the coarser mesh.
      for (int scale = fine > 0 ? -1 : 0; scale < 2; scale++) {
        float radius = scale < 0 ? .25f : (scale ? 1.5f : .5f);
        int l = lookup(i, 2 * axis, radius),
            r = lookup(i, 2 * axis + 1, radius);
        if (l < 0 || r < 0) continue;
        int a = ids[l], b = ids[i], c = ids[r];
        if (!a && !b && !c) continue;
        float u = span(i, l), v = span(i, r), ca = 2 * v / (u + v),
              cc = 2 * u / (u + v);
        if (scale < 0 && (u > .25001f || v > .25001f)) continue;
        float mass = area(i) * (scale < 0 ? fine : (scale ? lg : sh)) * .5f;
        // Coarse lattice stencils span 1 or 2 m in lieu of 0.5 or 1.5 m.
        mass *= min(1.f, radius * radius / (u * v));
        auto grad = [&](int k) { return axis ? p[k].sy : p[k].sx; };
        float q = min(p[l].q, min(p[i].q, p[r].q));
        float bend = q * u * v * (grad(r) - grad(l)) / (u + v);
        float delta = (x[l] - x[i]) * ca + (x[r] - x[i]) * cc;
        float steep = max(abs(p[l].h - p[i].h) / u, abs(p[r].h - p[i].h) / v);
        float abrupt = max(abs(x[l] - x[i]) / u, abs(x[r] - x[i]) / v);
        if (q > .4f && steep > 1.1f && abrupt > .90f) mass *= .1f;
        mass *= 1. + confidence * (1.f - q);
        if (mass < .000001f) continue;
        float offset = prior * (delta - bend);
        // Diagonal preconditioning. Each absolute row sum is four. Scale
        // the dual step and its contribution to the primal denominator
        // together. The fine rows get half weight here, independently of
        // their objective coefficient. Keep the original iteration budget.
        float w = scale < 0 ? .5f : 1.f;
        float sigma = w * .95f / (4 * step);
        rows.push_back({a, b, c, ca, cc, offset, mass, 0.f, sigma});
        nodes[a].tau += w * ca;
        nodes[b].tau += w * 2.f;
        nodes[c].tau += w * cc;
      }
    }
  }
  vector<array<int, 4>>().swap(adjacent);
  for (int i = 1; i <= count; i++)
    nodes[i].tau = step * .95f / max(1.f, nodes[i].tau);
  double l1 = 0, change = 0, maximum = 0;
  for (int k = 0; k < steps; k++) {
    for (auto& r : rows) {
      float dy =
          nodes[r.a].y * r.left - 2.f * nodes[r.i].y + nodes[r.b].y * r.right;
      r.p = clamp(r.p + r.sigma * (dy + r.offset), -r.cap, r.cap);
      nodes[r.a].gradient += r.left * r.p;
      nodes[r.i].gradient -= 2 * r.p;
      nodes[r.b].gradient += r.right * r.p;
    }
    change = 0;
    l1 = 0;
    maximum = 0;
    nodes[0].gradient = 0.f;
    for (int j = 1; j <= count; j++) {
      Node& q = nodes[j];
      float x0 = q.x;
      float next =
          (q.x + q.tau * (q.gain - q.gradient)) / (1.f + q.tau * q.mass);
      q.x = clamp(next, q.lo, q.hi);
      q.y = 2 * q.x - x0;
      q.gradient = 0;
      float diff = abs(q.x - x0);
      change += diff;
      l1 += abs(q.x);
      maximum = max(maximum, double(diff));
    }
  }
  info[0] = count;
  info[1] = rows.size();
  info[2] = l1;
  info[3] = change;
  info[4] = maximum;
  // Certify this iterate, independently of the float update accumulator.
  // For each row cap*|r| = max_{|p|<=cap} p*r, r = K*z + offset.
  // Evaluate the primal and dual slack separately to avoid cancellation.
  vector<double> kt(count + 1);
  double bend_gap = 0, point_gap = 0, total_mass = 0;
  for (const auto& r : rows) {
    const double l = r.left, h = r.right, p = r.p;
    if (!(abs(p) <= r.cap)) return -3;
    const double residual = l * nodes[r.a].x - 2. * nodes[r.i].x +
                            h * nodes[r.b].x + r.offset;
    bend_gap += (residual >= 0 ? r.cap - p : r.cap + p) * abs(residual);
    kt[r.a] += l * p;
    kt[r.i] -= 2. * p;
    kt[r.b] += h * p;
  }
  for (int j = 1; j <= count; j++) {
    const auto& v = nodes[j];
    const double mass = v.mass, q = v.gain - kt[j];
    if (!(mass > 0)) return -3;
    // w minimizes the Lagrangian in this coordinate for the current p.
    const double ideal = q / mass;
    const double w = clamp(ideal, double(v.lo), double(v.hi));
    const double dz = v.x - w;
    point_gap += mass * (.5 * dz * dz + (w - ideal) * dz);
    total_mass += mass;
  }
  info[5] = point_gap;
  info[6] = bend_gap;
  info[7] = total_mass;
  info[8] = count ? sqrt(2. * (point_gap + bend_gap) / total_mass) : 0.;
  if (!isfinite(info[8]) || !isfinite(total_mass)) return -3;
  for (int i = 0; i < n; i++) {
    out[i] = x[i] + nodes[ids[i]].x;
    if (!isfinite(out[i]) || out[i] < min(x[i], y[i]) - .0001f ||
        out[i] > max(x[i], y[i]) + .0001f)
      return -2;
  }
  return 0;
}
