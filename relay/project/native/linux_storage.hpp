#pragma once

#include <QDir>
#include <QFileInfo>
#include <QTemporaryFile>
#include <optional>
#ifdef Q_OS_LINUX
#include <unistd.h>
#endif

namespace relay::linux_storage {
struct Paths {
    QString library;
    QString cache;
};

// 先验证原始路径，避免 cleanPath 把空字符串、上级目录或资源路径变成可写目标。
inline bool validBase(const QString &path){
    if(path.isEmpty()||!path.isValidUtf16()||path.contains(QLatin1Char('\0'))||
       path.startsWith(QLatin1Char(':'))||path.startsWith(QStringLiteral("//"))||
       !QDir::isAbsolutePath(path)||path.contains(QStringLiteral("/../"))||
       path.endsWith(QStringLiteral("/..")))return false;
    return !QDir(QDir::cleanPath(path)).isRoot();
}

inline bool writableDirectory(const QString &path){
    QFileInfo info(path);
    if(info.isSymLink())return false;
    if(!info.exists()){
        if(!QDir().mkpath(path))return false;
        info.refresh();
    }
    if(!info.isDir()||info.isSymLink()||!info.isReadable()||!info.isWritable()||!info.isExecutable())
        return false;
#ifdef Q_OS_LINUX
    // 不使用其他用户的目录或扩大文件权限。仅检查本应用的三个目录。
    if(info.ownerId()!=::geteuid()||!info.permission(QFileDevice::ReadOwner|QFileDevice::WriteOwner|QFileDevice::ExeOwner))
        return false;
#endif
    // 只探测随机新建文件，不打开或替换既有的数据库、用户文件和缓存。
    QTemporaryFile probe(QDir(path).filePath(QStringLiteral(".relay-write-XXXXXX")));
    if(!probe.open()||probe.fileName().isEmpty()||probe.write("1",1)!=1||!probe.flush())return false;
    return probe.remove();
}

inline std::optional<Paths> prepare(const QString &base){
    if(!validBase(base))return std::nullopt;
    const QString root=QDir::cleanPath(base);
    if(!writableDirectory(root))return std::nullopt;
    const QDir dir(root);
    Paths paths{dir.filePath(QStringLiteral("library")),dir.filePath(QStringLiteral("cache"))};
    if(!writableDirectory(paths.library)||!writableDirectory(paths.cache))return std::nullopt;
    return paths;
}
} // namespace relay::linux_storage
