"""Use a Unix PTY where available, or an in-memory full-duplex pair on Windows."""
import os
import threading
from unittest.mock import patch


class MemorySerial:
    def __init__(self, *args, timeout=0.01, **kwargs):
        self.timeout = timeout
        self.closed = False
        self.rx = bytearray()
        self.tx = bytearray()
        self.cv = threading.Condition()

    @property
    def in_waiting(self):
        with self.cv:
            return len(self.rx)

    def inject(self, data):
        with self.cv:
            self.rx.extend(data)
            self.cv.notify_all()

    def read(self, n=1):
        with self.cv:
            self.cv.wait_for(lambda: self.rx or self.closed, self.timeout)
            if self.closed:
                raise OSError("serial closed")
            data = bytes(self.rx[:n])
            del self.rx[:n]
            return data

    def write(self, data):
        with self.cv:
            if self.closed:
                raise OSError("serial closed")
            self.tx.extend(data)
            return len(data)

    def close(self):
        with self.cv:
            self.closed = True
            self.cv.notify_all()


class SerialPair:
    def __init__(self):
        if os.name == "nt":
            self.port = "TEST-MEMORY"
            self.serial = MemorySerial()
            self.patch = patch("serial.Serial", return_value=self.serial)
            self.patch.start()
        else:
            import pty
            self.master, self.slave = pty.openpty()
            self.port = os.ttyname(self.slave)
            os.set_blocking(self.master, False)

    def write(self, data):
        if os.name == "nt":
            self.serial.inject(data)
        else:
            os.write(self.master, data)

    def read(self, n):
        if os.name == "nt":
            with self.serial.cv:
                data = bytes(self.serial.tx[:n])
                del self.serial.tx[:n]
                return data
        return os.read(self.master, n)

    def close(self):
        if os.name == "nt":
            self.patch.stop()
            self.serial.close()
        else:
            os.close(self.master)
            os.close(self.slave)
