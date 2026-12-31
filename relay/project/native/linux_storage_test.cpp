#include "linux_storage.hpp"
#include <QCoreApplication>
#include <QFile>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <cstdio>

namespace {
#define CHECK(condition) do { if(!(condition)){ \
    std::fprintf(stderr,"linux storage check failed at line %d\n",__LINE__);return false; \
} } while(false)

bool putMarker(const QString &name){
    QFile file(name);
    return file.open(QIODevice::WriteOnly|QIODevice::NewOnly)&&file.write("keep",4)==4&&file.flush();
}

bool markerIntact(const QString &name){
    QFile file(name);
    return file.open(QIODevice::ReadOnly)&&file.readAll()=="keep";
}

bool check(const QDir &root){
    using namespace relay::linux_storage;
    CHECK(!prepare(QString()));
    CHECK(!prepare(QStringLiteral("   ")));
    CHECK(!prepare(QStringLiteral("relative")));
    CHECK(!validBase(QStringLiteral("/")));
    CHECK(!validBase(QStringLiteral("//example/relay")));
    CHECK(!validBase(QStringLiteral(":/ui")));
    CHECK(!validBase(QStringLiteral("file:///example")));
    CHECK(!validBase(root.filePath(QStringLiteral("x/../outside"))));
    CHECK(!validBase(root.filePath(QStringLiteral("abc"))+QLatin1Char('\0')+QStringLiteral("def")));
    CHECK(!root.exists(QStringLiteral("relative")));

    const auto base=root.filePath(QStringLiteral("合成 目录/Relay"));
    const auto paths=prepare(base+QStringLiteral("/./"));
    CHECK(paths);
    CHECK(paths->library==base+QStringLiteral("/library")&&paths->cache==base+QStringLiteral("/cache"));
    const auto entries=QDir::AllEntries|QDir::Hidden|QDir::NoDotAndDotDot;
    CHECK(QDir(base).entryList(entries).size()==2);
    CHECK(QDir(paths->library).entryList(entries).isEmpty()&&QDir(paths->cache).entryList(entries).isEmpty());
    const auto marker=QDir(paths->library).filePath(QStringLiteral("existing.bin"));
    CHECK(putMarker(marker));
    const auto reopened=prepare(base);
    CHECK(reopened&&reopened->library==paths->library&&reopened->cache==paths->cache);
    CHECK(markerIntact(marker)&&QDir(paths->library).entryList(entries).size()==1);

    const auto occupied=root.filePath(QStringLiteral("occupied"));
    CHECK(putMarker(occupied));
    CHECK(!prepare(occupied)&&!prepare(occupied+QStringLiteral("/child"))&&markerIntact(occupied));
    for(const auto &name:{QStringLiteral("cache"),QStringLiteral("library")}){
        const QDir blocked(root.filePath(QStringLiteral("blocked-")+name));
        CHECK(root.mkpath(blocked.path()));
        const auto file=blocked.filePath(name);
        CHECK(putMarker(file)&&!prepare(blocked.path())&&markerIntact(file));
    }

#ifdef Q_OS_LINUX
    // 只在临时树内收紧和还原测试目录权限，不依赖测试进程是否拥有特殊权限。
    for(const auto &dir:{base,paths->library,paths->cache}){
        const auto original=QFileInfo(dir).permissions();
        CHECK(QFile::setPermissions(dir,QFileDevice::ReadOwner|QFileDevice::ExeOwner));
        const auto refused=!prepare(base);
        CHECK(QFile::setPermissions(dir,original));
        CHECK(refused&&prepare(base)&&markerIntact(marker));
    }
    const auto link=root.filePath(QStringLiteral("linked"));
    CHECK(QFile::link(base,link)&&!prepare(link)&&markerIntact(marker));
    const QDir alias(root.filePath(QStringLiteral("aliased")));
    CHECK(root.mkpath(alias.path())&&QFile::link(paths->library,alias.filePath(QStringLiteral("cache"))));
    CHECK(!prepare(alias.path())&&markerIntact(marker));

    const auto data=QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation);
    CHECK(data==root.filePath(QStringLiteral("Relay")));
    CHECK(prepare(data));
#endif
    return true;
}
} // namespace

int main(int argc,char **argv){
    const auto previous=QDir::currentPath();
    QTemporaryDir sandbox(QDir(previous).absoluteFilePath(QStringLiteral("relay-storage-XXXXXX")));
    if(!sandbox.isValid())return 2;
    const QByteArray path=QFile::encodeName(sandbox.path());
    for(const auto *key:{"HOME","USERPROFILE","APPDATA","LOCALAPPDATA","XDG_CONFIG_HOME",
                         "XDG_DATA_HOME","XDG_CACHE_HOME","TMPDIR","TMP","TEMP"})
        if(!qputenv(key,path))return 2;
    QCoreApplication app(argc,argv);
    app.setApplicationName(QStringLiteral("Relay"));
    if(!QDir::setCurrent(sandbox.path()))return 2;
    const bool ok=check(QDir(sandbox.path()));
    if(!QDir::setCurrent(previous))return 2;
    if(!ok)return 1;
    std::puts("linux storage ok");
    return 0;
}
