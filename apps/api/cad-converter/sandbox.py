"""Takes the network, the right to start programs and all files but its own away from this process.

The kernel keeps the rules (Landlock for files, seccomp for system calls), so nothing in a hostile
file or in a library can lift them. Linux on x86-64 or arm64 with Landlock only; anywhere else the
converter refuses to run.
"""
import ctypes
import os
import platform
import struct
import sys
from collections.abc import Iterable
from pathlib import Path

_ARCH = {
    # audit architecture, then socket, connect, execve, execveat, ptrace
    "x86_64": (0xC000003E, (41, 42, 59, 322, 101)),
    "aarch64": (0xC00000B7, (198, 203, 221, 281, 117)),
}
_LOAD, _EQUAL, _RETURN = 0x20, 0x15, 0x06
_ALLOW, _KILL, _ERRNO_EPERM = 0x7FFF0000, 0x80000000, 0x00050001
_PR_SET_NO_NEW_PRIVS, _PR_SET_SECCOMP, _MODE_FILTER = 38, 22, 2
# io_uring_setup, _enter and _register, the same on both: a ring can open sockets on its own.
_IO_URING = (425, 426, 427)
# x86-64 takes a second set of call numbers from here up, which a list of the first does not name.
_X32 = 0x40000000
_AT_LEAST = 0x35
# Landlock has the same numbers on both architectures.
_CREATE_RULESET, _ADD_RULE, _RESTRICT_SELF = 444, 445, 446
_ASK_VERSION, _PATH_BENEATH = 1, 1
_EXECUTE, _WRITE_FILE, _READ_FILE, _READ_DIR = 1, 2, 4, 8
_TRUNCATE, _IOCTL_DEV = 1 << 14, 1 << 15
# Making a link, a pipe, a socket or a device. The process that reads the results is not confined
# and would follow them, so this right is given nowhere.
_MAKE_SPECIAL = (1 << 6) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12)
_ON_A_FILE = _EXECUTE | _WRITE_FILE | _READ_FILE | _TRUNCATE | _IOCTL_DEV


class _Filter(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("instructions", ctypes.c_void_p)]


def _instruction(code: int, jump_true: int, jump_false: int, value: int) -> bytes:
    return struct.pack("HBBI", code, jump_true, jump_false, value)


def _checked(result: int, what: str) -> int:
    if result < 0:
        raise OSError(ctypes.get_errno(), f"{what} was refused")
    return result


def _confine_files(libc, read: Iterable[Path], write: Iterable[Path]) -> None:
    version = _checked(libc.syscall(_CREATE_RULESET, None, 0, _ASK_VERSION), "Landlock")
    # Every right this kernel knows of is taken away, unless a rule below gives it back.
    rights = 13 + (version >= 2) + (version >= 3) + (version >= 5)
    everything = (1 << rights) - 1
    attribute = ctypes.create_string_buffer(struct.pack("Q", everything))
    ruleset = _checked(libc.syscall(_CREATE_RULESET, attribute, 8, 0), "a Landlock ruleset")
    wanted = [(path, _READ_FILE | _READ_DIR) for path in read]
    wanted += [(path, everything & ~_MAKE_SPECIAL) for path in write]
    for path, allowed in wanted:
        if not os.path.exists(path):
            continue
        if not os.path.isdir(path):
            allowed &= _ON_A_FILE
        handle = os.open(path, os.O_PATH | os.O_CLOEXEC)
        try:
            rule = ctypes.create_string_buffer(struct.pack("=Qi", allowed, handle))
            _checked(libc.syscall(_ADD_RULE, ruleset, _PATH_BENEATH, rule, 0), "a Landlock rule")
        finally:
            os.close(handle)
    _checked(libc.syscall(_RESTRICT_SELF, ruleset, 0), "the file rule")
    os.close(ruleset)


def _interpreter_files() -> list[Path]:
    """What Python and its libraries are loaded from, some of it only when first used."""
    loaded_from = [entry for entry in sys.path if entry]
    system = ["/usr", "/lib", "/lib64", "/etc/ld.so.cache", "/dev/urandom", "/dev/null"]
    return [Path(entry) for entry in [sys.prefix, sys.base_prefix, *loaded_from, *system]]


def lock_down(read: Iterable[Path] = (), write: Iterable[Path] = ()) -> None:
    """Raises `OSError` when a rule cannot be set: the caller then reads nothing.

    Besides its interpreter's own files, the process can afterwards read what is under `read`, and
    read and write what is under `write`. In particular it cannot read `/proc`, where the settings
    of the process that started it can be seen.
    """
    machine = platform.machine()
    if machine not in _ARCH:
        raise OSError(f"no system call filter for {machine}")
    audit, denied = _ARCH[machine]
    denied += _IO_URING
    program = [
        _instruction(_LOAD, 0, 0, 4),  # the architecture of the call
        _instruction(_EQUAL, 1, 0, audit),
        _instruction(_RETURN, 0, 0, _KILL),
        _instruction(_LOAD, 0, 0, 0),  # its number
        _instruction(_AT_LEAST, 0, 1, _X32),
        _instruction(_RETURN, 0, 0, _KILL),
    ]
    for index, number in enumerate(denied):
        program.append(_instruction(_EQUAL, len(denied) - index, 0, number))
    program.append(_instruction(_RETURN, 0, 0, _ALLOW))
    program.append(_instruction(_RETURN, 0, 0, _ERRNO_EPERM))
    code = ctypes.create_string_buffer(b"".join(program))
    rule = _Filter(len(program), ctypes.cast(code, ctypes.c_void_p))
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "no_new_privs was refused")
    _confine_files(libc, [*_interpreter_files(), *read], write)
    if libc.prctl(_PR_SET_SECCOMP, _MODE_FILTER, ctypes.byref(rule), 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "the system call filter was refused")
