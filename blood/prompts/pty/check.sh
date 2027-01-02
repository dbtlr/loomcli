#!/bin/sh
# Asks questions in a real terminal and reads what it shows. Needs tmux and a built toolchain, and
# takes a few seconds. Each case starts a shell in tmux, types at it, and then compares the
# terminal's settings with what they were.
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)
work="$root/.scratch/pty-check.$$"
mkdir -p "$work"
app="$work/app"
# A socket's path may not be long, so tmux is given this one from inside its folder.
tm() { (cd "$work" && tmux -S tmux -f /dev/null "$@"); }
trap 'tm kill-server 2>/dev/null || :; rm -rf "$work"' EXIT
cd "$root"
blood build loom.prompts.pty.main -o "$app" >/dev/null
printf '#!/bin/sh\nprintf "from the editor\\n" > "$1"\n' > "$work/ed"
chmod +x "$work/ed"

screen() { tm capture-pane -p -t "$1" -S - 2>/dev/null | sed -e '/^$/d'; }
fail() { echo "FAIL $1: $2" >&2; screen "$1" >&2; exit 1; }
# Waits for a line the screen shows, for five seconds at most.
see() {
    tries=0
    until screen "$1" | grep -qF -- "$2"; do
        tries=$((tries + 1))
        [ "$tries" -lt 100 ] || fail "$1" "never showed: $2"
        sleep 0.05
    done
}
# Starts a case: the words for the program, and any variables before them.
start() {
    name=$1
    shift
    cat > "$work/$name.sh" <<EOF
# Ctrl-C reaches every program of the job, and this one has to outlive it.
trap : INT
# tmux keeps a screen cleared from its first cell, so the first row is not the program's.
echo "$name"
stty -g > "$work/$name.before"
env TMPDIR="$work" $*
echo "exit \$?"
stty -g > "$work/$name.after"
sleep 30
EOF
    tm new-session -d -s "$name" -x 60 -y 20 "env -u CI -u VISUAL -u ACCESSIBLE -u NO_COLOR TERM=xterm-256color sh '$work/$name.sh'"
}
type_in() { tm send-keys -t "$1" "$2"; }
# Checks how a case ended: its exit code, the terminal's settings, the cursor, and that every frame
# replaced the one before it.
ended() {
    see "$1" "exit $2"
    tries=0
    until [ -s "$work/$1.after" ]; do
        tries=$((tries + 1))
        [ "$tries" -lt 100 ] || fail "$1" "did not end"
        sleep 0.05
    done
    cmp -s "$work/$1.before" "$work/$1.after" || fail "$1" "left the terminal's settings changed"
    [ "$(tm display-message -p -t "$1" '#{cursor_flag}')" = 1 ] || fail "$1" "left the cursor hidden"
    [ -z "$(screen "$1" | sort | uniq -d)" ] || fail "$1" "left a frame behind"
    echo "ok $1"
    [ -z "${SHOW:-}" ] || screen "$1" | sed 's/^/    /'
}

start asks "$app" all
see asks "? Name › localhost"
tm send-keys -t asks -l "bob"
see asks "? Name › bob"
type_in asks Enter
see asks "❯ north"
type_in asks Down
see asks "❯ south"
type_in asks Enter
see asks "? Token ›"
tm send-keys -t asks -l "hunter2"
type_in asks Enter
ended asks 0
see asks "bob/south/7"
if screen asks | grep -q hunter2; then fail asks "showed the secret"; fi

start interrupt "$app" all
see interrupt "? Name ›"
type_in interrupt C-c
ended interrupt 130
see interrupt "? Name · cancelled"

start terminated "$app" all
see terminated "? Name ›"
pkill -TERM -f "^$app all" || fail terminated "was not running"
ended terminated 143
see terminated "? Name · cancelled"

start plain ACCESSIBLE=1 "$app" all
see plain "Name [localhost]:"
type_in plain Enter
see plain "Enter a number [1]:"
type_in plain 2
type_in plain Enter
see plain "Token:"
tm send-keys -t plain -l "hunter2"
type_in plain Enter
ended plain 0
see plain "localhost/south/7"
if screen plain | grep -q hunter2; then fail plain "showed the secret"; fi

start spinner "$app" spin
see spinner "Working ·"
frames=""
for _ in 1 2 3 4 5 6; do
    frames="$frames$(screen spinner | grep 'Working ·' | cut -c1-3 || :) "
    sleep 0.09
done
ended spinner 0
see spinner "ℹ halfway"
see spinner "✔ Worked · 1."
[ "$(printf '%s' "$frames" | tr ' ' '\n' | sed '/^$/d' | sort -u | wc -l)" -ge 2 ] || fail spinner "never turned: $frames"

start stopped "$app" wait
see stopped "Waiting ·"
type_in stopped C-c
ended stopped 130
see stopped "■ Waiting (cancelled)"

start piped "$app" wait "2>&1 | cat"
see piped "ℹ Waiting"
type_in piped C-c
# `cat` is the program whose exit code the shell reads.
ended piped 130

start both "$app" both
see both "? Name ›"
pkill -TERM -f "^$app both" || fail both "was not running"
ended both 143
see both "? Name · cancelled"
see both "■ Setting up (cancelled)"

start hanging "$app" hang
see hanging "Searching…"
type_in hanging C-c
see hanging "? Country · cancelled"
# The terminal is given back at once, and the source is still busy. A second Ctrl-C ends it.
[ "$(tm display-message -p -t hanging '#{cursor_flag}')" = 1 ] || fail hanging "left the cursor hidden"
if screen hanging | grep -q "exit"; then fail hanging "did not wait for its source"; fi
type_in hanging C-c
ended hanging 130

start edits EDITOR="$work/ed" "$app" edit
see edits "Press Enter to open your editor"
type_in edits Enter
ended edits 0
see edits "? Notes · from the editor"
[ -z "$(find "$work" -mindepth 1 -type d)" ] || fail edits "left its folder behind"

# A stop needs a shell with job control, which takes the terminal back in the meantime.
tm new-session -d -s stops -x 60 -y 20 "env -u CI -u ACCESSIBLE TERM=xterm-256color PS1='> ' bash --norc --noprofile -i"
see stops ">"
tm send-keys -t stops -l "stty -g > '$work/stops.before'; '$app' all; stty -g > '$work/stops.after'; echo exit"
type_in stops Enter
see stops "? Name ›"
tm send-keys -t stops -l "ab"
see stops "? Name › ab"
type_in stops C-z
see stops "Stopped"
tm send-keys -t stops -l "fg"
type_in stops Enter
see stops "? Name › ab"
tm send-keys -t stops -l "c"
see stops "? Name › abc"
type_in stops C-c
see stops "? Name · cancelled"
tm send-keys -t stops -l "stty -g > '$work/stops.after'; echo over"
type_in stops Enter
see stops "over"
cmp -s "$work/stops.before" "$work/stops.after" || fail stops "left the terminal's settings changed"
echo "ok stops"
[ -z "${SHOW:-}" ] || screen stops | sed 's/^/    /'
