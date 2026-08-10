#pragma once

#include <vector>
#include <cmath>
#include <string>
#include <utility>
#include <cstddef>
#include <sstream>
#include <iomanip>
#include <algorithm>

namespace papershapeview {

struct Point2D {
    float x;
    float y;

    Point2D operator+(const Point2D& o) const { return {x + o.x, y + o.y}; }
    Point2D operator-(const Point2D& o) const { return {x - o.x, y - o.y}; }
    Point2D operator*(float s) const { return {x * s, y * s}; }

    float distance_sq(const Point2D& o) const {
        float dx = x - o.x;
        float dy = y - o.y;
        return dx * dx + dy * dy;
    }
};

struct Cubic {
    Point2D p0; // Anchor start
    Point2D p1; // Control 1
    Point2D p2; // Control 2
    Point2D p3; // Anchor end

    // Split cubic at parameter u in (0, 1) using de Casteljau's algorithm
    std::pair<Cubic, Cubic> split(float u) const {
        Point2D p01 = p0 * (1.0f - u) + p1 * u;
        Point2D p12 = p1 * (1.0f - u) + p2 * u;
        Point2D p23 = p2 * (1.0f - u) + p3 * u;

        Point2D p012 = p01 * (1.0f - u) + p12 * u;
        Point2D p123 = p12 * (1.0f - u) + p23 * u;

        Point2D p_split = p012 * (1.0f - u) + p123 * u;

        Cubic left  = {p0, p01, p012, p_split};
        Cubic right = {p_split, p123, p23, p3};
        return {left, right};
    }

    Cubic interpolate(const Cubic& target, float t) const {
        return {
            p0 * (1.0f - t) + target.p0 * t,
            p1 * (1.0f - t) + target.p1 * t,
            p2 * (1.0f - t) + target.p2 * t,
            p3 * (1.0f - t) + target.p3 * t
        };
    }
};

class Shape {
public:
    std::vector<Cubic> cubics;

    // Convert flat float array (8 floats per cubic) into Shape
    static Shape fromFlatArray(const std::vector<float>& flat) {
        Shape s;
        size_t count = flat.size() / 8;
        s.cubics.reserve(count);
        for (size_t i = 0; i < count; i++) {
            s.cubics.push_back({
                {flat[i * 8 + 0], flat[i * 8 + 1]},
                {flat[i * 8 + 2], flat[i * 8 + 3]},
                {flat[i * 8 + 4], flat[i * 8 + 5]},
                {flat[i * 8 + 6], flat[i * 8 + 7]}
            });
        }
        return s;
    }

    // Convert Shape back into flat float array
    std::vector<float> toFlatArray() const {
        std::vector<float> flat;
        flat.reserve(cubics.size() * 8);
        for (const auto& c : cubics) {
            flat.push_back(c.p0.x); flat.push_back(c.p0.y);
            flat.push_back(c.p1.x); flat.push_back(c.p1.y);
            flat.push_back(c.p2.x); flat.push_back(c.p2.y);
            flat.push_back(c.p3.x); flat.push_back(c.p3.y);
        }
        return flat;
    }

    // Equalize cubics count between two shapes by splitting long cubics via de Casteljau
    static void equalize_cubics(Shape& shapeA, Shape& shapeB) {
        while (shapeA.cubics.size() < shapeB.cubics.size()) {
            subdivide_longest_cubic(shapeA);
        }
        while (shapeB.cubics.size() < shapeA.cubics.size()) {
            subdivide_longest_cubic(shapeB);
        }
    }

private:
    static void subdivide_longest_cubic(Shape& shape) {
        if (shape.cubics.empty()) return;

        size_t max_idx = 0;
        float max_dist = -1.0f;
        for (size_t i = 0; i < shape.cubics.size(); ++i) {
            float dist = shape.cubics[i].p0.distance_sq(shape.cubics[i].p3);
            if (dist > max_dist) {
                max_dist = dist;
                max_idx = i;
            }
        }

        auto split_pair = shape.cubics[max_idx].split(0.5f);
        shape.cubics[max_idx] = split_pair.first;
        shape.cubics.insert(shape.cubics.begin() + max_idx + 1, split_pair.second);
    }
};

class Morph {
private:
    Shape startShape;
    Shape endShape;
    size_t optimal_shift = 0;
    bool is_reversed = false;

public:
    Morph(Shape start, Shape end) : startShape(start), endShape(end) {
        // Step 1: Equalize cubic counts using de Casteljau
        Shape::equalize_cubics(startShape, endShape);

        // Step 2: Find optimal rotation shift & winding direction to prevent spinning / card flip
        find_optimal_rotation();
    }

    void find_optimal_rotation() {
        size_t n = startShape.cubics.size();
        if (n == 0) return;

        size_t best_shift = 0;
        bool best_reversed = false;
        float min_cost = 1e18f;

        for (bool reversed : {false, true}) {
            for (size_t shift = 0; shift < n; ++shift) {
                float current_cost = 0.0f;
                for (size_t i = 0; i < n; ++i) {
                    size_t target_idx = reversed ? (shift + n - i) % n : (shift + i) % n;
                    const auto& cA = startShape.cubics[i];
                    const auto& cB = endShape.cubics[target_idx];

                    current_cost += cA.p0.distance_sq(cB.p0) +
                                    cA.p1.distance_sq(cB.p1) +
                                    cA.p2.distance_sq(cB.p2) +
                                    cA.p3.distance_sq(cB.p3);
                }
                if (current_cost < min_cost) {
                    min_cost = current_cost;
                    best_shift = shift;
                    best_reversed = reversed;
                }
            }
        }
        optimal_shift = best_shift;
        is_reversed = best_reversed;
    }

    size_t get_optimal_shift() const { return optimal_shift; }
    bool get_is_reversed() const { return is_reversed; }

    const Shape& get_start_shape() const { return startShape; }
    const Shape& get_end_shape() const { return endShape; }

    // Returns morphed cubics at progress t in [0.0, 1.0]
    std::vector<Cubic> evaluate(float raw_t) const {
        float t = std::clamp(raw_t, 0.0f, 1.0f);
        size_t n = startShape.cubics.size();
        std::vector<Cubic> result;
        result.reserve(n);

        for (size_t i = 0; i < n; ++i) {
            size_t target_idx = is_reversed ? (optimal_shift + n - i) % n : (optimal_shift + i) % n;
            const auto& cA = startShape.cubics[i];
            const auto& cB = endShape.cubics[target_idx];
            if (is_reversed) {
                // If winding direction is reversed, target cubic end-points are flipped
                Cubic flippedCB = {cB.p3, cB.p2, cB.p1, cB.p0};
                result.push_back(cA.interpolate(flippedCB, t));
            } else {
                result.push_back(cA.interpolate(cB, t));
            }
        }

        if (!result.empty()) {
            result.back().p3 = result.front().p0;
        }

        return result;
    }

    // Utility: Convert evaluated cubics to SVG path data string
    static std::string to_svg_path(const std::vector<Cubic>& cubics) {
        if (cubics.empty()) return "";

        std::stringstream ss;
        ss << std::fixed << std::setprecision(2);

        ss << "M " << cubics[0].p0.x << " " << cubics[0].p0.y << " ";
        for (const auto& c : cubics) {
            ss << "C " << c.p1.x << " " << c.p1.y << ", "
               << c.p2.x << " " << c.p2.y << ", "
               << c.p3.x << " " << c.p3.y << " ";
        }
        ss << "Z";
        return ss.str();
    }
};

} // namespace papershapeview
