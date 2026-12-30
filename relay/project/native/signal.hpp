#pragma once
#include <array>
#include <cmath>
#include <cstdint>

namespace relay {
inline constexpr int hz = 100;
inline constexpr int batchPeriodMs = 30;
inline constexpr int maxBatch = 200;
using Signal = std::array<double, 10>;

// This is an offline source. No physical device handles are opened.
inline Signal generate(double t) {
    using std::sin;
    return {
        -14+8*sin(1.11*t+.38)+3*sin(2.2*t+.3),
        25+4.6*sin(.84*t+.9)+2.3*sin(1.84*t-1.3),
        14+6.2*sin(.93*t+2.3)+3.5*sin(1.42*t+.1),
        -23+10*sin(1.53*t+1.9)+4*sin(.93*t+1.1),
        -9+12*sin(1.28*t+2.3)+3*sin(2.45*t),
        7+14*sin(1.36*t-.86)+6*sin(2.1*t+.3),
        29*sin(1.8*t),22*sin(.77*t+1.4),35*sin(.95*t+.5),24*sin(1.55*t+1.8)
    };
}

// Use a monotonic time base. Bound backlog after a sleeping computer wakes.
class Clock {
    std::int64_t sent_ = 0;
public:
    template <typename Sink> void advance(std::int64_t elapsedMs, Sink&& send) {
        const auto now = elapsedMs*hz/1000;
        if (sent_ < now-maxBatch) sent_=now-maxBatch;
        while(sent_<now) {
            const double t=static_cast<double>(++sent_)/hz;
            send(t,generate(t));
        }
    }
};
}
