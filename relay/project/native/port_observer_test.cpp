#include "port_observer.h"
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
        return result.contains("ok") && !ok(result) && !result.value("error").toString().isEmpty();
    }
    static QByteArray bytes(const QVariantMap &packet) {
        return QByteArray::fromBase64(packet.value("data").toByteArray(), QByteArray::AbortOnBase64DecodingErrors);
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
            CHECK(!p.input_ && !p.idle_.isActive());
            CHECK(failed(p.openAt(key, baud, session)));
        }
    }
    void isolation() {
        PortObserver p(true);
        const auto key = list(p);
        const QString a = "reader-a", b = "reader-b";
        CHECK(ok(p.openAt(key, 115200, a)));
        const auto first = p.readPacket(a);
        CHECK(ok(first) && bytes(first) == "time_ms,temperature,humidity\r");
        CHECK(failed(p.openAt(key, 115200, b)));
        p.closeSession(a);
        CHECK(ok(p.openAt(key, 115200, b)));
        const auto stale = p.readPacket(a);
        CHECK(failed(stale) && stale.value("data").toString().isEmpty());
        CHECK(QJsonObject::fromVariantMap(stale).value("data").isString());
        p.closeSession(a);
        p.closeSession("");
        CHECK(list(p) != key);
        const auto one = p.readPacket(b);
        const auto two = p.readPacket(b);
        CHECK(ok(one) && ok(two));
        CHECK(bytes(one) == bytes(first));
        CHECK(bytes(two) == "\n0,21.5,46\r\n20,21.6,46.3\r\n40,21.7,46.2\r\n");
        const auto empty = p.readPacket(b);
        CHECK(ok(empty) && empty.value("data").toString().isEmpty());
        CHECK(QJsonObject::fromVariantMap(empty).value("data").isString());
        p.closeSession(b);
        CHECK(failed(p.readPacket(b)));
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
        }
        CHECK(received == data);
        p.closeSession("at-limit");
        inject("overflow", data + 'x');
        CHECK(!p.input_);
        const auto overflow = p.readPacket("overflow");
        CHECK(failed(overflow) && overflow.value("error").toString().contains("64 KiB"));
        CHECK(overflow.value("data").toString().isEmpty());
        CHECK(ok(p.openAt(list(p), 9600, "detached")));
        if (p.input_) p.input_->close();
        const auto detached = p.readPacket("detached");
        CHECK(failed(detached) && detached.value("error").toString().contains("断开"));
        CHECK(!p.input_ && !p.idle_.isActive());
        CHECK(ok(p.openAt(list(p), 9600, "finished")));
        CHECK(p.input_ && QMetaObject::invokeMethod(p.input_, "readChannelFinished", Qt::DirectConnection));
        CHECK(!p.input_ && !p.idle_.isActive() && failed(p.readPacket("finished")));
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
        CHECK(failed(idle.readPacket("stalled-1")) && !idle.input_);
        CHECK(ok(idle.openAt(list(idle), 9600, "listener")));
        CHECK(ok(active.openAt(list(active), 9600, "polling-1")));
        QEventLoop loop;
        QTimer::singleShot(2000, &loop, [&] {
            CHECK(failed(idle.readPacket("stalled-1")));
            CHECK(ok(active.readPacket("polling-1")));
        });
        QTimer::singleShot(5300, Qt::PreciseTimer, &loop, &QEventLoop::quit);
        loop.exec();
        CHECK(!idle.input_ && !idle.idle_.isActive());
        const auto expired = idle.readPacket("listener");
        CHECK(failed(expired) && expired.value("error").toString().contains("5 秒"));
        CHECK(ok(active.readPacket("polling-1")));
    }
#undef CHECK
};

int main(int argc, char **argv) {
    QCoreApplication app(argc, argv);
    PortObserverTest tests;
    tests.contract();
    tests.isolation();
    tests.bounds();
    tests.timeout();
    std::cout << tests.checks << " simulated serial checks, " << tests.failures << " failures\n";
    return tests.failures ? 1 : 0;
}
