#pragma once

#include <QVariantMap>
#include <chrono>
#include <optional>

namespace relay {

// 每次成功打开时新建，仅保存计数和单调时刻。快照不包含端口、会话标识或原始数据。
class ReceiveStats final {
public:
    using Clock = std::chrono::steady_clock;
    using Stamp = Clock::time_point;

    explicit ReceiveStats(qint64 limit, Stamp opened = Clock::now())
        : limit_(limit), opened_(opened) {}

    // 打开、可读通知、读取前后各取一次待读量。峰值限于实际采样到的缓存水位。
    [[nodiscard]] bool observe(qint64 waiting) {
        if (waiting < 0 || waiting > limit_) return false;
        buffered_ = waiting;
        highWater_ = qMax(highWater_, waiting);
        return true;
    }

    // 成功读取完成时调用。只累计原始字节和非空块，首包时间包含等待首次轮询的时间。
    // 空轮询保留上次非空读取时刻。未收到数据时两个可空字段都返回 JSON null。
    [[nodiscard]] std::optional<QVariantMap> received(qint64 count, Stamp now = Clock::now()) {
        // WebChannel 经 JSON 传输，超过 JS 安全整数范围前停止，避免悄悄丢失精度。
        constexpr qint64 safeInteger = (qint64{1} << 53) - 1;
        if (count < 0 || count > limit_ || bytes_ > safeInteger - count || now < previous_)
            return std::nullopt;
        previous_ = now;
        if (count > 0) {
            if (!first_) first_ = now;
            last_ = now;
            bytes_ += count;
            ++packets_;
        }
        return QVariantMap{
            {"elapsedMs", ms(now - opened_)}, {"bytes", bytes_}, {"packets", packets_},
            {"firstMs", first_ ? QVariant(ms(*first_ - opened_)) : QVariant::fromValue(nullptr)},
            {"idleMs", last_ ? QVariant(ms(now - *last_)) : QVariant::fromValue(nullptr)},
            {"buffered", buffered_}, {"highWater", highWater_}, {"limit", limit_}
        };
    }

private:
    static qint64 ms(Clock::duration duration) {
        return std::chrono::duration_cast<std::chrono::milliseconds>(duration).count();
    }
    const qint64 limit_;
    const Stamp opened_;
    Stamp previous_ = opened_;
    std::optional<Stamp> first_, last_;
    qint64 bytes_ = 0, packets_ = 0, buffered_ = 0, highWater_ = 0;
};

} // namespace relay
