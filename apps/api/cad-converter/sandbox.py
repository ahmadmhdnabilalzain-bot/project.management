"""Takes the network, and the right to start programs, away from this process.

The kernel keeps the rule (seccomp), so nothing in a hostile file or in a library can lift it.
Linux on x86-64 or arm64 only; anywhere else the converter refuses to run.
"""
import ctypes
import platform
import struct

_ARCH = {
    # audit architecture, then socket, connect, execve, execveat, ptrace
    "x86_64": (0xC000003E, (41, 42, 59, 322, 101)),
    "aarch64": (0xC00000B7, (198, 203, 221, 281, 117)),
}
_LOAD, _EQUAL, _RETURN = 0x20, 0x15, 0x06
_ALLOW, _KILL, _ERRNO_EPERM = 0x7FFF0000, 0x80000000, 0x00050001
_PR_SET_NO_NEW_PRIVS, _PR_SET_SECCOMP, _MODE_FILTER = 38, 22, 2


class _Filter(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("instructions", ctypes.c_void_p)]


def _instruction(code: int, jump_true: int, jump_false: int, value: int) -> bytes:
    return struct.pack("HBBI", code, jump_true, jump_false, value)


def lock_down() -> None:
    """Raises `OSError` when the rule cannot be set: the caller then reads nothing."""
    machine = platform.machine()
    if machine not in _ARCH:
        raise OSError(f"no system call filter for {machine}")
    audit, denied = _ARCH[machine]
    program = [
        _instruction(_LOAD, 0, 0, 4),  # the architecture of the call
        _instruction(_EQUAL, 1, 0, audit),
        _instruction(_RETURN, 0, 0, _KILL),
        _instruction(_LOAD, 0, 0, 0),  # its number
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
    if libc.prctl(_PR_SET_SECCOMP, _MODE_FILTER, ctypes.byref(rule), 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "the system call filter was refused")
