#!/usr/bin/perl
# Starts a program that reads somebody's upload with no more than it needs:
#
#   confine.pl [--read PATH]... [--write PATH]... -- /path/to/program ARGS
#
# The program can read what is under --read and the system's libraries, and read and write plain
# files and folders under --write. It cannot make a link, a pipe or a socket, open a connection,
# start another process, signal, trace or read another one, or change the rights or owner of a file.
# The kernel keeps these rules (Landlock for files, seccomp for system calls), so nothing in the
# program can lift them. Linux on x86-64 or arm64 with Landlock (5.13 or later) only. Where a rule
# cannot be set, this exits with 125 and the program is not started.
#
# Perl, because every Debian image has it, also the ones that have no compiler and no Python.
use strict;
use warnings;
use Fcntl qw(O_RDONLY);
use POSIX ();

sub refuse { print STDERR "confine: @_\n"; exit 125 }

# prctl, seccomp's architecture, and the system calls by what is done with them.
my %ARCH = (
    x86_64 => {
        prctl => 157, audit => 0xC000003E,
        # socket, connect, execveat, ptrace, process_vm_readv and _writev, pidfd_getfd,
        # fork, vfork, and io_uring (a ring can open sockets on its own).
        refused => [41, 42, 322, 101, 310, 311, 438, 57, 58, 425, 426, 427,
            # tkill, pidfd_send_signal, rt_sigqueueinfo, rt_tgsigqueueinfo
            200, 424, 129, 297,
            # truncate, and the rights, owner and attributes of a file
            76, 90, 91, 92, 93, 94, 260, 268, 452, 188, 189, 190, 197, 198, 199],
        clone => 56, signal => [62, 234], prlimit => 302, fcntl => 72, ioctl => 16,
    },
    aarch64 => {
        prctl => 167, audit => 0xC00000B7,
        refused => [198, 203, 281, 117, 270, 271, 438, 425, 426, 427,
            130, 424, 138, 240,
            45, 52, 53, 54, 55, 452, 5, 6, 7, 14, 15, 16],
        clone => 220, signal => [129, 131], prlimit => 261, fcntl => 25, ioctl => 29,
    },
);
# Landlock has the same numbers on both architectures.
my ($CREATE_RULESET, $ADD_RULE, $RESTRICT_SELF) = (444, 445, 446);
my ($EXECUTE, $WRITE_FILE, $READ_FILE, $READ_DIR) = (1, 2, 4, 8);
my ($TRUNCATE, $IOCTL_DEV) = (1 << 14, 1 << 15);
# Making a link, a pipe, a socket or a device: whoever reads the results would follow them.
my $MAKE_SPECIAL = (1 << 6) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12);
my $ON_A_FILE = $EXECUTE | $WRITE_FILE | $READ_FILE | $TRUNCATE | $IOCTL_DEV;
my $O_PATH = 010000000;

my (@read, @write);
while (@ARGV) {
    my $option = shift @ARGV;
    last if $option eq '--';
    my $path = shift @ARGV;
    refuse('an option has no path') unless defined $path && $path =~ m{^/};
    if    ($option eq '--read')  { push @read,  $path }
    elsif ($option eq '--write') { refuse("no folder $path") unless -e $path; push @write, $path }
    else                         { refuse("unknown option $option") }
}
my @program = @ARGV;
refuse('no program') unless @program && $program[0] =~ m{^/};

my $machine = (POSIX::uname())[4];
my $arch = $ARCH{$machine} or refuse("no rules for $machine");
my $prctl = $arch->{prctl};

syscall($prctl, 38, 1, 0, 0, 0) == 0 or refuse("no_new_privs: $!");

# Files.
my $version = syscall($CREATE_RULESET, 0, 0, 1);
refuse("Landlock is not available: $!") if $version < 1;
# Every right this kernel knows of is taken away, unless a rule below gives it back.
my $rights = 13 + ($version >= 2) + ($version >= 3) + ($version >= 5);
my $everything = (1 << $rights) - 1;
my $attribute = pack('Q', $everything);
my $ruleset = syscall($CREATE_RULESET, $attribute, 8, 0);
refuse("a Landlock ruleset: $!") if $ruleset < 0;

sub allow {
    my ($path, $allowed, $needed) = @_;
    # Not every system has each of the library folders.
    return if !-e $path && !$needed;
    $allowed &= $ON_A_FILE unless -d $path;
    sysopen(my $handle, $path, $O_PATH) or refuse("cannot open $path: $!");
    my $rule = pack('Q l', $allowed, fileno($handle));
    syscall($ADD_RULE, $ruleset + 0, 1, $rule, 0) == 0 or refuse("a rule for $path: $!");
    close($handle);
}

# The system's libraries and what loading them reads.
allow($_, $READ_FILE | $READ_DIR)
    for qw(/usr /lib /lib64 /etc/ld.so.cache /etc/ssl/openssl.cnf /dev/null /dev/urandom);
allow($_, $READ_FILE | $READ_DIR, 1) for @read;
allow($_, $everything & ~$EXECUTE & ~$MAKE_SPECIAL, 1) for @write;
# Only the program itself and the loader of its libraries can be started.
allow($program[0], $EXECUTE | $READ_FILE, 1);
allow($_, $EXECUTE | $READ_FILE)
    for qw(/lib64/ld-linux-x86-64.so.2 /lib/ld-linux-aarch64.so.1);
syscall($RESTRICT_SELF, $ruleset + 0, 0) == 0 or refuse("the file rule: $!");

# System calls. Each instruction: code, jump if true, jump if false, value. Each rule below is a
# block of its own that ends in an answer, and is skipped whole for any other call.
my ($LOAD, $EQUAL, $AT_LEAST, $ANY_BIT, $RETURN) = (0x20, 0x15, 0x35, 0x45, 0x06);
my ($ALLOW, $KILL, $EPERM, $ENOSYS) = (0x7FFF0000, 0x80000000, 0x00050001, 0x00050026);
my ($FIRST_ARGUMENT, $SECOND_ARGUMENT) = (16, 24);
sub on_call {
    my ($number, @then) = @_;
    return ([$EQUAL, 0, scalar @then, $number], @then);
}
# Refused where the second argument is one of the values.
sub refused_for {
    my @values = @_;
    my @tests = map { [$EQUAL, @values - $_, 0, $values[$_]] } 0 .. $#values;
    return ([$LOAD, 0, 0, $SECOND_ARGUMENT], @tests, [$RETURN, 0, 0, $ALLOW], [$RETURN, 0, 0, $EPERM]);
}
# Allowed where the first argument is one of the values: this process's own number, or 0.
sub only_for {
    my @values = @_;
    my @tests = map { [$EQUAL, @values - 1 - $_, 0, $values[$_]] } 0 .. $#values;
    $tests[-1][2] = 1;
    return ([$LOAD, 0, 0, $FIRST_ARGUMENT], @tests, [$RETURN, 0, 0, $ALLOW], [$RETURN, 0, 0, $EPERM]);
}

my @filter = (
    [$LOAD,   0, 0, 4],          # the architecture of the call
    [$EQUAL,  1, 0, $arch->{audit}],
    [$RETURN, 0, 0, $KILL],
    [$LOAD,   0, 0, 0],          # its number
    # x86-64 has a second set of numbers from here up, which the rules below would not catch.
    [$AT_LEAST, 0, 1, 0x40000000],
    [$RETURN,   0, 0, $KILL],
);
push @filter, on_call($_, [$RETURN, 0, 0, $EPERM]) for @{ $arch->{refused} };
# A thread is allowed, a process is not. clone3 hides what is asked from the filter, so it is said
# to be missing, and the library then asks by clone.
push @filter, on_call(435, [$RETURN, 0, 0, $ENOSYS]);
push @filter, on_call($arch->{clone},
    [$LOAD, 0, 0, $FIRST_ARGUMENT], [$ANY_BIT, 0, 1, 0x10000],
    [$RETURN, 0, 0, $ALLOW], [$RETURN, 0, 0, $EPERM]);
# Itself it may signal, as when it aborts, and its own limits it may set.
push @filter, on_call($_, only_for($$)) for @{ $arch->{signal} };
push @filter, on_call($arch->{prlimit}, only_for(0, $$));
# No owner is named for a pipe or a socket: F_SETOWN and F_SETOWN_EX, FIOSETOWN and SIOCSPGRP.
push @filter, on_call($arch->{fcntl}, refused_for(8, 15));
push @filter, on_call($arch->{ioctl}, refused_for(0x8901, 0x8902));
push @filter, [$RETURN, 0, 0, $ALLOW];
my $code = join '', map { pack('S C C L', @$_) } @filter;
my $rule = pack('S x![J] J', scalar @filter, unpack('J', pack('P', $code)));
syscall($prctl, 22, 2, $rule, 0, 0) == 0 or refuse("the system call filter: $!");

exec { $program[0] } @program or refuse("cannot start $program[0]: $!");
