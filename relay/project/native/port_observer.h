#pragma once

#include "receive_stats.hpp"
#include <QBuffer>
#include <QCoreApplication>
#include <QDeadlineTimer>
#include <QGuiApplication>
#include <QHash>
#include <QSet>
#include <QTimer>
#include <QUuid>
#include <QVariantMap>
#include <optional>
#ifdef RELAY_HAS_SERIALPORT
#include <QtSerialPort/QSerialPort>
#include <QtSerialPort/QSerialPortInfo>
#endif

// WebChannel 只暴露列表、手选打开、拉取和关闭。所有端口对象留在 Qt 主线程。
class PortObserver final : public QObject {
    Q_OBJECT
public:
    explicit PortObserver(bool selfTest, QObject *parent = nullptr)
        : QObject(parent), selfTest_(selfTest) {
        idle_.setSingleShot(true);
        idle_.setTimerType(Qt::PreciseTimer);
        connect(&idle_, &QTimer::timeout, this, [this] {
            // 过期通知可能晚于新一轮轮询或会话切换，以当前截止时刻为准。
            if (!input_) return;
            if (deadline_.hasExpired()) stop(idleError());
            else if (!idle_.isActive()) idle_.start(int(qMax<qint64>(1, deadline_.remainingTime())));
        });
        // --verify 在隐藏窗口中只读内存样本，不能接触系统串口。
        if (!selfTest_) {
            if (auto *app = qobject_cast<QGuiApplication *>(QCoreApplication::instance())) {
                connect(app, &QGuiApplication::applicationStateChanged, this,
                        &PortObserver::onApplicationStateChanged);
            }
        }
    }

    ~PortObserver() override { stop(); }

    Q_INVOKABLE QVariantMap listPorts() {
        QVariantList ports;
        if (selfTest_) {
            sampleKey_ = newKey();
            ports.append(QVariantMap{{"key", sampleKey_}, {"name", "TEST-CSV"}});
        } else {
#ifdef RELAY_HAS_SERIALPORT
            choices_.clear();
            if (!foreground()) {
                stop(backgroundError());
                return {{"supported", true}, {"ports", ports}, {"error", backgroundError()}};
            }
            for (const auto &info : QSerialPortInfo::availablePorts()) {
                const auto name = info.portName();
                if (name.isEmpty() || name.size() > 80 || name.contains('/') || name.contains('\\'))
                    continue;
                const auto key = newKey();
                choices_.insert(key, info);
                ports.append(QVariantMap{{"key", key}, {"name", name}});
            }
#else
            return {{"supported", false}, {"ports", ports}, {"error", unavailableError()}};
#endif
        }
        return {{"supported", true}, {"ports", ports}};
    }

    Q_INVOKABLE QVariantMap openAt(QString key, int baud, QString session) {
#ifndef RELAY_HAS_SERIALPORT
        if (!selfTest_) return failure(unavailableError());
#endif
        enforceLimits();
        if (!foreground()) return failure(backgroundError());
        if (input_) return failure("请先关闭当前串口会话");
        if (!validSession(session) || used_.contains(session))
            return failure("会话标识无效或已使用，请重新打开");
        if (used_.size() >= MaxSessions)
            return failure("本次运行的串口会话数已达上限，请重启应用后重试");
        if (!validBaud(baud)) return failure("请选择列表中的波特率");
        if (key.isEmpty() || key.size() != 36) return failure(selectionError());

        if (selfTest_) {
            if (key != sampleKey_) return failure(selectionError());
            auto *sample = new QBuffer(this);
            sample->setData("time_ms,temperature,humidity\r\n0,21.5,46\r\n20,21.6,46.3\r\n40,21.7,46.2\r\n");
            sample->open(QIODevice::ReadOnly);
            input_ = sample;
        } else {
#ifdef RELAY_HAS_SERIALPORT
            const auto selected = choices_.constFind(key);
            if (selected == choices_.cend()) return failure(selectionError());
            // 再次枚举核对同名端口是否被替换。路径与设备标识从不交给页面。
            QSerialPortInfo current;
            for (const auto &info : QSerialPortInfo::availablePorts()) {
                if (matches(*selected, info)) {
                    current = info;
                    break;
                }
            }
            if (current.isNull()) {
                choices_.remove(key);
                return failure(selectionError());
            }
            if (!foreground()) return failure(backgroundError());
            auto *port = new QSerialPort(current, this);
            // 额外一个字节用于区分“恰好满”和“已超限”，不静默截断。
            port->setReadBufferSize(MaxBuffered + 1);
            if (!port->setBaudRate(baud) || !port->setFlowControl(QSerialPort::NoFlowControl)
                || !port->open(QIODevice::ReadOnly)) {
                delete port;
                return failure("无法只读打开串口，请检查占用、权限和波特率");
            }
            input_ = port;
            connect(port, &QSerialPort::errorOccurred, this, [this, session](QSerialPort::SerialPortError error) {
                if (session_ == session && error != QSerialPort::NoError) stop(disconnectedError());
            });
#endif
        }
        session_ = session;
        used_.insert(session);
        stats_.emplace(MaxBuffered);
        connect(input_, &QIODevice::readyRead, this, [this, session] {
            if (session_ == session) enforceLimits();
        });
        connect(input_, &QIODevice::readChannelFinished, this, [this, session] {
            if (session_ == session) stop(disconnectedError());
        });
        renew();
        enforceLimits();
        if (!input_) return failure(reason_);
        return {{"ok", true}};
    }

    Q_INVOKABLE QVariantMap readPacket(QString session) {
        if (!input_ || session != session_) return failedRead(session);
        const auto waiting = enforceLimits();
        if (!input_ || session != session_) return failedRead(session);
        qint64 count = qMin(MaxPacket, waiting);
        // 首个样本包在 CR 与 LF 之间断开，让集成测试覆盖跨包解析。
        constexpr qint64 firstPart = sizeof("time_ms,temperature,humidity\r") - 1;
        if (selfTest_ && input_->pos() == 0) count = qMin(count, firstPart);
        QByteArray packet;
        if (count > 0) {
            packet.resize(count);
            const auto size = input_->read(packet.data(), count);
            if (!input_ || session != session_) return failedRead(session);
            if (size < 0) {
                stop(disconnectedError());
                return failedRead(session);
            }
            packet.resize(size);
        }
        // 读期间可能断开、进入后台或超过水位上限。失败不交付数据，也不发布统计。
        enforceLimits();
        if (!input_ || session != session_) return failedRead(session);
        const auto stats = stats_->received(packet.size());
        if (!stats) {
            stop(QStringLiteral("串口接收计量超出范围，会话已关闭"));
            return failedRead(session);
        }
        renew();
        return {{"ok", true}, {"data", QString::fromLatin1(packet.toBase64())}, {"stats", *stats}};
    }

    Q_INVOKABLE void closeSession(QString session) {
        if (session == session_) stop();
    }

private:
    friend struct PortObserverTest;
    static constexpr qint64 MaxPacket = 16 * 1024;
    static constexpr qint64 MaxBuffered = 64 * 1024;
    static constexpr qsizetype MaxSessions = 4096;
    static constexpr int IdleMs = 5000;

    const bool selfTest_;
    QString sampleKey_;
#ifdef RELAY_HAS_SERIALPORT
    QHash<QString, QSerialPortInfo> choices_;
    static bool matches(const QSerialPortInfo &a, const QSerialPortInfo &b) {
        return a.portName() == b.portName() && a.systemLocation() == b.systemLocation()
            && a.serialNumber() == b.serialNumber() && a.manufacturer() == b.manufacturer()
            && a.description() == b.description()
            && a.hasVendorIdentifier() == b.hasVendorIdentifier()
            && (!a.hasVendorIdentifier() || a.vendorIdentifier() == b.vendorIdentifier())
            && a.hasProductIdentifier() == b.hasProductIdentifier()
            && (!a.hasProductIdentifier() || a.productIdentifier() == b.productIdentifier());
    }
#endif
    QIODevice *input_ = nullptr;
    QString session_, ended_, reason_;
    QSet<QString> used_;  // 达到上限后拒绝新会话，绝不淘汰旧标识再允许重放。
    std::optional<relay::ReceiveStats> stats_;
    QDeadlineTimer deadline_;
    QTimer idle_;

    static QString newKey() { return QUuid::createUuid().toString(QUuid::WithoutBraces); }
    static QString unavailableError() { return QStringLiteral("此版本未包含 Qt 串口模块"); }
    static QString selectionError() { return QStringLiteral("串口列表已更新或设备已变化，请重新选择"); }
    static QString backgroundError() { return QStringLiteral("窗口不在前台，请返回后重新打开串口"); }
    static QString disconnectedError() { return QStringLiteral("串口已断开或读取失败，请重新选择"); }
    static QString idleError() { return QStringLiteral("5 秒未轮询，串口会话已关闭"); }
    static QVariantMap failure(const QString &error) { return {{"ok", false}, {"error", error}}; }

    QVariantMap failedRead(const QString &session) const {
        const auto error = session == ended_ && !reason_.isEmpty()
            ? reason_ : QStringLiteral("串口会话已失效，请重新打开");
        return {{"ok", false}, {"data", QString()}, {"error", error}};
    }

    static bool validSession(const QString &id) {
        if (id.size() < 8 || id.size() > 64) return false;
        for (const auto c : id) {
            if (!(c >= 'a' && c <= 'z') && !(c >= 'A' && c <= 'Z')
                && !(c >= '0' && c <= '9') && c != '-') return false;
        }
        return true;
    }

    static bool validBaud(int baud) {
        switch (baud) {
        case 9600: case 19200: case 38400: case 57600:
        case 115200: case 230400: case 460800: case 921600: return true;
        default: return false;
        }
    }

    bool foreground() const {
        return selfTest_ || (qobject_cast<QGuiApplication *>(QCoreApplication::instance())
            && QGuiApplication::applicationState() == Qt::ApplicationActive);
    }

    void onApplicationStateChanged(Qt::ApplicationState state) {
        if (state != Qt::ApplicationActive) stop(backgroundError());
    }

    void renew() {
        deadline_.setRemainingTime(IdleMs, Qt::PreciseTimer);
        idle_.start(IdleMs);
    }

    qint64 enforceLimits() {
        if (!input_) return 0;
        if (!foreground()) stop(backgroundError());
        else if (deadline_.hasExpired()) stop(idleError());
        else if (!input_->isReadable()) stop(disconnectedError());
        else {
            const auto waiting = input_->bytesAvailable();
            if (waiting < 0) stop(disconnectedError());
            else if (!stats_->observe(waiting))
                stop(QStringLiteral("串口待收数据超过 64 KiB，会话已关闭"));
            else return waiting;
        }
        return 0;
    }

    void stop(const QString &reason = {}) {
        if (!input_) return;
        idle_.stop();
        ended_ = session_;
        reason_ = reason;
        session_.clear();
        stats_.reset();
        auto *previous = input_;
        input_ = nullptr;
        previous->disconnect(this);
        previous->close();
        previous->deleteLater();
    }
};
