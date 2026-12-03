#!/usr/bin/env python3
"""Send one HMP command to a QEMU monitor unix socket and print the reply.
Usage: qemu-mon.py SOCKET "screendump /path/out.ppm" """
import socket, sys, time

s = socket.socket(socket.AF_UNIX)
s.connect(sys.argv[1])
s.settimeout(5)
time.sleep(0.3)
try:
    s.recv(65536)  # banner + prompt
except socket.timeout:
    pass
s.sendall((sys.argv[2] + "\n").encode())
time.sleep(float(sys.argv[3]) if len(sys.argv) > 3 else 3)
try:
    print(s.recv(65536).decode(errors="replace").replace("\r", ""))
except socket.timeout:
    print("(no reply)")
