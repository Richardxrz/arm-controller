#include "port_observer.h"
#include <QEvent>
#include <QEventLoop>
#include <QJsonObject>
#include <QPointer>
#include <iostream>

// 即使测试目标链接了 QtSerialPort，所有打开和读取都只走内存样本。
struct PortObserverTest {
    int checks = 0;
    int failures = 0;

    void check(bool ok, const char *condition, int line) {
        ++checks;
        if (!ok) {
            std::cerr << "port_observer_test.cpp:" << line << ": " << condition << '\n';
            ++failures;
        }
    }
#define CHECK(test) check((test), #test, __LINE__)

    static bool ok(const QVariantMap &result) { return result.value("ok").toBool(); }
    static bool failed(const QVariantMap &result) {
        return result.contains("ok") && !ok(result) && !result.contains("stats")
            && !result.value("error").toString().isEmpty();
    }
    static QByteArray bytes(const QVariantMap &packet) {
        return QByteArray::fromBase64(packet.value("data").toByteArray(), QByteArray::AbortOnBase64DecodingErrors);
    }
    QJsonObject snapshot(const QVariantMap &reply, qint64 total, qint64 blocks, qint64 waiting, qint64 peak) {
        const auto object = QJsonObject::fromVariantMap(reply);
        const auto stats = object.value("stats").toObject();
        CHECK(ok(reply) && object.size() == 3 && object.value("data").isString());
        CHECK(stats.size() == 8);
        CHECK(stats.value("bytes").toInteger(-1) == total);
        CHECK(stats.value("packets").toInteger(-1) == blocks);
        CHECK(stats.value("buffered").toInteger(-1) == waiting);
        CHECK(stats.value("highWater").toInteger(-1) == peak);
        CHECK(stats.value("limit").toInteger(-1) == 65536);
        const auto elapsed = stats.value("elapsedMs").toInteger(-1);
        CHECK(elapsed >= 0);
        if (blocks == 0) {
            CHECK(stats.value("firstMs").isNull() && stats.value("idleMs").isNull());
        } else {
            const auto first = stats.value("firstMs").toInteger(-1);
            const auto idle = stats.value("idleMs").toInteger(-1);
            CHECK(first >= 0 && idle >= 0 && first + idle <= elapsed);
            if (!bytes(reply).isEmpty()) CHECK(idle == 0);
        }
        return stats;
    }
    void metering() {
        using namespace std::chrono_literals;
        const relay::ReceiveStats::Stamp start{};
        relay::ReceiveStats meter(64, start);
        auto read = [&](qint64 count, std::chrono::milliseconds elapsed) {
            const auto result = meter.received(count, start + elapsed);
            CHECK(result.has_value());
            return QJsonObject::fromVariantMap(result.value_or(QVariantMap{}));
        };
        const auto empty = read(0, 17ms);
        CHECK(empty.value("elapsedMs").toInteger(-1) == 17);
        CHECK(empty.value("firstMs").isNull() && empty.value("idleMs").isNull());
        CHECK(empty.value("bytes").toInteger(-1) == 0 && empty.value("packets").toInteger(-1) == 0);
        CHECK(empty.value("buffered").toInteger(-1) == 0 && empty.value("highWater").toInteger(-1) == 0);
        CHECK(meter.observe(58) && meter.observe(38));
        const auto first = read(20, 120ms);
        CHECK(first.value("firstMs").toInteger(-1) == 120 && first.value("idleMs").toInteger(-1) == 0);
        CHECK(first.value("buffered").toInteger(-1) == 38 && first.value("highWater").toInteger(-1) == 58);
        CHECK(meter.observe(64) && meter.observe(0));
        CHECK(!meter.observe(65) && !meter.observe(-1));
        CHECK(!meter.received(-1, start + 121ms) && !meter.received(65, start + 121ms));
        CHECK(!meter.received(1, start + 119ms));
        const auto second = read(64, 137ms);
        CHECK(second.value("firstMs").toInteger(-1) == 120 && second.value("idleMs").toInteger(-1) == 0);
        CHECK(read(0, 150ms).value("idleMs").toInteger(-1) == 13);
        const QJsonObject expected{{"elapsedMs", 200}, {"bytes", 84}, {"packets", 2},
                                   {"firstMs", 120}, {"idleMs", 63}, {"buffered", 0},
                                   {"highWater", 64}, {"limit", 64}};
        CHECK(read(0, 200ms) == expected);
        relay::ReceiveStats instant(1, start);
        auto now = instant.received(1, start);
        CHECK(now && QJsonObject::fromVariantMap(*now).value("firstMs").toInteger(-1) == 0);
        constexpr qint64 safe = (qint64{1} << 53) - 1;
        relay::ReceiveStats large(safe, start);
        CHECK(large.received(safe, start).has_value() && !large.received(1, start));
        const auto full = large.received(0, start);
        CHECK(full && QJsonObject::fromVariantMap(*full).value("bytes").toInteger(-1) == safe);
    }
    QString list(PortObserver &p) {
        const auto result = p.listPorts();
        const auto ports = result.value("ports").toList();
        CHECK(result.value("supported").toBool() && !result.contains("error"));
        CHECK(ports.size() == 1);
        const auto entry = ports.value(0).toMap();
        CHECK(entry.size() == 2 && entry.value("name") == "TEST-CSV");
        const auto key = entry.value("key").toString();
        CHECK(!key.isEmpty() && !key.contains("TEST-CSV"));
        return key;
    }
    void contract() {
        const auto &meta = PortObserver::staticMetaObject;
        CHECK(meta.methodCount() - meta.methodOffset() == 4);
        CHECK(meta.indexOfMethod("listPorts()") >= 0);
        CHECK(meta.indexOfMethod("openAt(QString,int,QString)") >= 0);
        CHECK(meta.indexOfMethod("readPacket(QString)") >= 0);
        CHECK(meta.indexOfMethod("closeSession(QString)") >= 0);
#ifndef RELAY_HAS_SERIALPORT
        PortObserver unsupported(false);
        const auto result = unsupported.listPorts();
        CHECK(!result.value("supported").toBool() && result.value("ports").toList().isEmpty());
        CHECK(!result.value("error").toString().isEmpty());
        CHECK(failed(unsupported.openAt("TEST-CSV", 9600, "no-port-1")));
        CHECK(failed(unsupported.readPacket("no-port-1")) && !unsupported.stats_);
#endif
        PortObserver p(true);
        const QString id = "Test-123";
        CHECK(failed(p.readPacket(id)));
        CHECK(failed(p.openAt("", 9600, id)));
        const auto oldKey = list(p);
        const auto key = list(p);
        CHECK(oldKey != key);
        for (const auto &invalid : QStringList{oldKey, "COM1", "/dev/ttyUSB0", "TEST-CSV", " ", key + "\n"})
            CHECK(failed(p.openAt(invalid, 9600, id)));
        for (const auto &invalid : QStringList{"", "1234567", "a_b-cdef", "空白空白空白空白", "test xyz", "test-abc\n",
                                               QString(65, 'a'), QString("test-ab") + QChar(0)})
            CHECK(failed(p.openAt(key, 9600, invalid)));
        for (const int baud : {-1, 0, 1200, 115201, 1000000})
            CHECK(failed(p.openAt(key, baud, id)));
        for (const int baud : {9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600}) {
            const auto session = baud == 9600 ? id : QString::number(baud).rightJustified(64, 'A');
            CHECK(ok(p.openAt(key, baud, session)));
            CHECK(p.input_ && p.input_->isReadable() && !p.input_->isWritable());
            p.closeSession(session);
            CHECK(!p.input_ && !p.idle_.isActive() && !p.stats_);
            CHECK(failed(p.openAt(key, baud, session)));
        }
    }
    void isolation() {
        PortObserver p(true);
        const auto key = list(p);
        const QString a = "reader-a", b = "reader-b";
        CHECK(ok(p.openAt(key, 115200, a)));
        const auto sampleSize = p.input_ ? p.input_->size() : 0;
        const auto first = p.readPacket(a);
        CHECK(ok(first) && bytes(first) == "time_ms,temperature,humidity\r");
        snapshot(first, bytes(first).size(), 1, sampleSize - bytes(first).size(), sampleSize);
        CHECK(failed(p.openAt(key, 115200, b)));
        QPointer<QIODevice> previous = p.input_;
        p.closeSession(a);
        CHECK(ok(p.openAt(key, 115200, b)));
        CHECK(previous && QMetaObject::invokeMethod(previous, "readChannelFinished", Qt::DirectConnection));
        CHECK(QMetaObject::invokeMethod(&p.idle_, "timeout", Qt::DirectConnection));
        CHECK(p.input_ && p.idle_.isActive());
        const auto stale = p.readPacket(a);
        CHECK(failed(stale) && stale.value("data").toString().isEmpty());
        CHECK(QJsonObject::fromVariantMap(stale).value("data").isString());
        p.closeSession(a);
        p.closeSession("");
        CHECK(list(p) != key);
        const auto one = p.readPacket(b);
        const auto two = p.readPacket(b);
        CHECK(ok(one) && ok(two));
        const auto s1 = snapshot(one, bytes(one).size(), 1, sampleSize - bytes(one).size(), sampleSize);
        const auto s2 = snapshot(two, sampleSize, 2, 0, sampleSize);
        CHECK(s1.value("firstMs") == s2.value("firstMs"));
        CHECK(bytes(one) == bytes(first));
        CHECK(bytes(two) == "\n0,21.5,46\r\n20,21.6,46.3\r\n40,21.7,46.2\r\n");
        const auto empty = p.readPacket(b);
        CHECK(ok(empty) && empty.value("data").toString().isEmpty());
        CHECK(QJsonObject::fromVariantMap(empty).value("data").isString());
        const auto s3 = snapshot(empty, sampleSize, 2, 0, sampleSize);
        CHECK(s3.value("firstMs") == s1.value("firstMs"));
        CHECK(s3.value("elapsedMs").toInteger() >= s2.value("elapsedMs").toInteger());
        p.closeSession(b);
        CHECK(failed(p.readPacket(b)));
    }
    void idleAndBackground() {
        PortObserver p(true);
        const auto key = list(p);
        const QString a = "empty-01", b = "empty-02";
        CHECK(ok(p.openAt(key, 9600, a)));
        auto *buffer = qobject_cast<QBuffer *>(p.input_);
        CHECK(buffer != nullptr);
        if (!buffer) return;
        const auto size = buffer->size();
        // 打开时已观测到内存样本水位，移动游标让前两次轮询都读不到数据。
        CHECK(buffer->seek(size));
        snapshot(p.readPacket(a), 0, 0, 0, size);
        snapshot(p.readPacket(a), 0, 0, 0, size);
        CHECK(buffer->seek(0));
        const auto first = p.readPacket(a);
        snapshot(first, bytes(first).size(), 1, size - bytes(first).size(), size);
        p.onApplicationStateChanged(Qt::ApplicationInactive);
        CHECK(!p.input_ && !p.stats_ && !p.idle_.isActive());
        p.onApplicationStateChanged(Qt::ApplicationActive);
        const auto stale = p.readPacket(a);
        CHECK(failed(stale) && stale.value("error") == PortObserver::backgroundError());
        CHECK(failed(p.openAt(key, 9600, a)));
        CHECK(ok(p.openAt(key, 9600, b)));
        CHECK(p.input_ && p.input_->seek(size));
        snapshot(p.readPacket(b), 0, 0, 0, size);
    }
    void historyLimit() {
        PortObserver p(true);
        const auto key = list(p);
        for (qsizetype i = 0; i < PortObserver::MaxSessions; ++i) {
            const auto id = QStringLiteral("session-%1").arg(i);
            if (!ok(p.openAt(key, 9600, id))) break;
            p.closeSession(id);
            if (i % 64 == 63) QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        }
        CHECK(p.used_.size() == PortObserver::MaxSessions);
        const auto denied = p.openAt(key, 9600, "too-many");
        CHECK(failed(denied) && denied.value("error").toString().contains("上限"));
        CHECK(failed(p.openAt(key, 9600, "session-0")) && p.used_.contains("session-0"));
        CHECK(p.used_.size() == PortObserver::MaxSessions && !p.used_.contains("too-many"));
        CHECK(!p.input_ && !p.stats_ && !p.idle_.isActive());
    }
    void bounds() {
        PortObserver p(true);
        auto inject = [&](const QString &id, const QByteArray &data) {
            CHECK(ok(p.openAt(list(p), 9600, id)));
            auto *buffer = qobject_cast<QBuffer *>(p.input_);
            CHECK(buffer != nullptr);
            if (!buffer) return;
            buffer->close();
            buffer->setData(data);
            CHECK(buffer->open(QIODevice::ReadOnly));
            CHECK(QMetaObject::invokeMethod(buffer, "readyRead", Qt::DirectConnection));
        };
        QByteArray data(64 * 1024, '\0');
        for (qsizetype i = 0; i < data.size(); ++i) data[i] = char(i % 256);
        inject("at-limit", data);
        QByteArray received;
        for (int i = 0; i < 5; ++i) {
            const auto packet = p.readPacket("at-limit");
            const auto chunk = bytes(packet);
            CHECK(ok(packet) && !chunk.isEmpty() && chunk.size() <= 16 * 1024);
            received += chunk;
            snapshot(packet, received.size(), i + 1, data.size() - received.size(), data.size());
        }
        CHECK(received == data);
        p.closeSession("at-limit");
        // 只有 readyRead 看见峰值。第一次轮询前跳到末尾，不把缓存水位计作已交付数据。
        inject("burst-01", data);
        CHECK(p.input_ && p.input_->seek(data.size()));
        snapshot(p.readPacket("burst-01"), 0, 0, 0, data.size());
        p.closeSession("burst-01");
        CHECK(ok(p.openAt(list(p), 9600, "burst-02")));
        const auto initial = p.input_ ? p.input_->size() : 0;
        CHECK(initial > 0 && initial < data.size() && p.input_->seek(initial));
        snapshot(p.readPacket("burst-02"), 0, 0, 0, initial);
        p.closeSession("burst-02");
        inject("overflow", data + 'x');
        CHECK(!p.input_ && !p.stats_);
        const auto overflow = p.readPacket("overflow");
        CHECK(failed(overflow) && overflow.value("error").toString().contains("64 KiB"));
        CHECK(overflow.value("data").toString().isEmpty());
        CHECK(ok(p.openAt(list(p), 9600, "detached")));
        if (p.input_) p.input_->close();
        const auto detached = p.readPacket("detached");
        CHECK(failed(detached) && detached.value("error").toString().contains("断开"));
        CHECK(!p.input_ && !p.idle_.isActive() && !p.stats_);
        CHECK(ok(p.openAt(list(p), 9600, "finished")));
        CHECK(p.input_ && QMetaObject::invokeMethod(p.input_, "readChannelFinished", Qt::DirectConnection));
        CHECK(!p.input_ && !p.idle_.isActive() && !p.stats_ && failed(p.readPacket("finished")));
        QPointer<QIODevice> stream;
        {
            PortObserver owner(true);
            CHECK(ok(owner.openAt(list(owner), 9600, "destroyed")));
            stream = owner.input_;
            CHECK(stream && stream->isOpen());
        }
        CHECK(stream.isNull());
    }
    void timeout() {
        PortObserver idle(true), active(true);
        CHECK(ok(idle.openAt(list(idle), 9600, "stalled-1")));
        idle.deadline_.setRemainingTime(0);
        CHECK(failed(idle.readPacket("stalled-1")) && !idle.input_ && !idle.stats_);
        CHECK(ok(idle.openAt(list(idle), 9600, "listener")));
        CHECK(ok(active.openAt(list(active), 9600, "polling-1")));
        QEventLoop loop;
        QTimer::singleShot(2000, &loop, [&] {
            CHECK(failed(idle.readPacket("stalled-1")));
            CHECK(ok(active.readPacket("polling-1")));
        });
        QTimer::singleShot(5300, Qt::PreciseTimer, &loop, &QEventLoop::quit);
        loop.exec();
        CHECK(!idle.input_ && !idle.idle_.isActive() && !idle.stats_);
        const auto expired = idle.readPacket("listener");
        CHECK(failed(expired) && expired.value("error").toString().contains("5 秒"));
        CHECK(ok(active.readPacket("polling-1")));
    }
#undef CHECK
};

int main(int argc, char **argv) {
    QCoreApplication app(argc, argv);
    PortObserverTest tests;
    tests.metering();
    tests.contract();
    tests.isolation();
    tests.idleAndBackground();
    tests.historyLimit();
    tests.bounds();
    tests.timeout();
    std::cout << tests.checks << " simulated serial checks, " << tests.failures << " failures\n";
    return tests.failures ? 1 : 0;
}
