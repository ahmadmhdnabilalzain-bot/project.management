#!/usr/bin/perl
# Starts a program that reads somebody's upload with no more than it needs:
#
#   confine.pl [--read PATH]... [--write PATH]... -- /path/to/program ARGS
#
# The program can read what is under --read and the system's libraries, read and write what is under
# --write, and start nothing but itself. It cannot open a connection, trace or read another process.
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

# prctl, seccomp's architecture, and the calls that are refused: socket, connect, execveat, ptrace,
# process_vm_readv, process_vm_writev, the three of io_uring (a ring can open sockets on its own),
# pidfd_getfd.
my %ARCH = (
    x86_64  => [157, 0xC000003E, [41, 42, 322, 101, 310, 311, 425, 426, 427, 438]],
    aarch64 => [167, 0xC00000B7, [198, 203, 281, 117, 270, 271, 425, 426, 427, 438]],
);
# Landlock has the same numbers on both architectures.
my ($CREATE_RULESET, $ADD_RULE, $RESTRICT_SELF) = (444, 445, 446);
my ($EXECUTE, $WRITE_FILE, $READ_FILE, $READ_DIR) = (1, 2, 4, 8);
my ($TRUNCATE, $IOCTL_DEV) = (1 << 14, 1 << 15);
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
my ($prctl, $audit, $denied) = @$arch;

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
allow($_, $everything & ~$EXECUTE, 1) for @write;
# Only the program itself and the loader of its libraries can be started.
allow($program[0], $EXECUTE | $READ_FILE, 1);
allow($_, $EXECUTE | $READ_FILE)
    for qw(/lib64/ld-linux-x86-64.so.2 /lib/ld-linux-aarch64.so.1);
syscall($RESTRICT_SELF, $ruleset + 0, 0) == 0 or refuse("the file rule: $!");

# System calls. Each instruction: code, jump if true, jump if false, value.
my ($LOAD, $EQUAL, $AT_LEAST, $RETURN) = (0x20, 0x15, 0x35, 0x06);
my ($ALLOW, $KILL, $EPERM) = (0x7FFF0000, 0x80000000, 0x00050001);
my @filter = (
    [$LOAD,   0, 0, 4],          # the architecture of the call
    [$EQUAL,  1, 0, $audit],
    [$RETURN, 0, 0, $KILL],
    [$LOAD,   0, 0, 0],          # its number
    # x86-64 has a second set of numbers from here up, which the list below would not catch.
    [$AT_LEAST, 0, 1, 0x40000000],
    [$RETURN,   0, 0, $KILL],
);
for my $index (0 .. $#$denied) {
    push @filter, [$EQUAL, @$denied - $index, 0, $denied->[$index]];
}
push @filter, [$RETURN, 0, 0, $ALLOW], [$RETURN, 0, 0, $EPERM];
my $code = join '', map { pack('S C C L', @$_) } @filter;
my $rule = pack('S x![J] J', scalar @filter, unpack('J', pack('P', $code)));
syscall($prctl, 22, 2, $rule, 0, 0) == 0 or refuse("the system call filter: $!");

exec { $program[0] } @program or refuse("cannot start $program[0]: $!");
