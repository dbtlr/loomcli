#!/bin/sh
# Asks questions in a real terminal and reads what it shows. Needs tmux and a built toolchain, and
# takes a few seconds. Each case starts a shell in tmux, types at it, and then compares the
# terminal's settings with what they were. Cases run four at a time. A case named `unwinds-..` runs
# the program that listens for signals itself and gives its work time to unwind.
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)
work="$root/.scratch/pty-check.$$"
mkdir -p "$work"
# A socket's path may not be long, so tmux is given this one from inside its folder.
tm() { (cd "$work" && tmux -S tmux -f /dev/null "$@"); }
trap 'tm kill-server 2>/dev/null || :; rm -rf "$work"' EXIT
cd "$root"
if [ -n "${APP:-}" ]; then cp "$APP" "$work/app"; else blood build loom.prompts.pty.main -o "$work/app" >/dev/null; fi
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
    # Each case has a name of its own for the program, so a signal reaches that one alone.
    ln -f "$work/app" "$work/$name.app"
    cat > "$work/$name.sh" <<EOF
# Ctrl-C reaches every program of the job, and this one has to outlive it.
trap : INT
# tmux keeps a screen cleared from its first cell, so the first row is not the program's.
echo "$name"
stty -g > "$work/$name.before"
env TMPDIR="$work" ${UNWINDS:+UNWINDS=1} $*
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

case_asks() {
    start asks "$work/asks.app" all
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
}

case_interrupt() {
    start interrupt "$work/interrupt.app" all
    see interrupt "? Name ›"
    type_in interrupt C-c
    ended interrupt 130
    see interrupt "? Name · cancelled"
}

case_terminated() {
    start terminated "$work/terminated.app" all
    see terminated "? Name ›"
    pkill -TERM -f "^$work/terminated.app all" || fail terminated "was not running"
    ended terminated 143
    see terminated "? Name · cancelled"
}

case_plain() {
    start plain ACCESSIBLE=1 "$work/plain.app" all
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
}

case_spinner() {
    start spinner "$work/spinner.app" spin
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
}

case_stopped() {
    start stopped "$work/stopped.app" wait
    see stopped "Waiting ·"
    type_in stopped C-c
    ended stopped 130
    see stopped "■ Waiting (cancelled)"
}

case_piped() {
    start piped "$work/piped.app" wait "2>&1 | cat"
    see piped "ℹ Waiting"
    type_in piped C-c
    # `cat` is the program whose exit code the shell reads.
    ended piped 130
}

case_both() {
    start both "$work/both.app" both
    see both "? Name ›"
    pkill -TERM -f "^$work/both.app both" || fail both "was not running"
    ended both 143
    see both "? Name · cancelled"
    see both "■ Setting up (cancelled)"
}

case_hanging() {
    start hanging "$work/hanging.app" hang
    see hanging "Searching…"
    type_in hanging C-c
    see hanging "? Country · cancelled"
    # The terminal is given back at once, and the source is still busy. A second Ctrl-C ends it.
    [ "$(tm display-message -p -t hanging '#{cursor_flag}')" = 1 ] || fail hanging "left the cursor hidden"
    if screen hanging | grep -q "exit"; then fail hanging "did not wait for its source"; fi
    type_in hanging C-c
    ended hanging 130
}

case_edits() {
    start edits EDITOR="$work/ed" "$work/edits.app" edit
    see edits "Press Enter to open your editor"
    type_in edits Enter
    ended edits 0
    see edits "? Notes · from the editor"
    [ -z "$(find "$work" -mindepth 1 -type d)" ] || fail edits "left its folder behind"
}

case_stops() {
    ln -f "$work/app" "$work/stops.app"
    # A stop needs a shell with job control, which takes the terminal back in the meantime.
    tm new-session -d -s stops -x 60 -y 20 "env -u CI -u ACCESSIBLE TERM=xterm-256color PS1='> ' bash --norc --noprofile -i"
    see stops ">"
    tm send-keys -t stops -l "stty -g > '$work/stops.before'; '$work/stops.app' all; stty -g > '$work/stops.after'; echo exit"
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
}

case_unwinds_tidy() {
    start unwinds-tidy "$work/unwinds-tidy.app" tidy
    see unwinds-tidy "Tidying ·"
    type_in unwinds-tidy C-c
    ended unwinds-tidy 130
    see unwinds-tidy "■ Tidying (cancelled)"
    see unwinds-tidy "ℹ tidied"
}

case_unwinds_hangup() {
    start unwinds-hangup "$work/unwinds-hangup.app" tidy
    see unwinds-hangup "Tidying ·"
    pkill -HUP -f "^$work/unwinds-hangup.app" || fail unwinds-hangup "was not running"
    ended unwinds-hangup 129
    see unwinds-hangup "ℹ tidied"
}

case_unwinds_nohup() {
    # `nohup` asks the program to outlive its terminal. Another signal still ends it in time.
    start unwinds-nohup nohup "$work/unwinds-nohup.app" tidy "> '$work/nohup.txt' 2>&1"
    tries=0
    until grep -q "Tidying" "$work/nohup.txt" 2>/dev/null; do
        tries=$((tries + 1))
        [ "$tries" -lt 100 ] || fail unwinds-nohup "never began"
        sleep 0.05
    done
    pkill -HUP -f "^$work/unwinds-nohup.app" || fail unwinds-nohup "was not running"
    sleep 0.7
    pkill -TERM -f "^$work/unwinds-nohup.app" || fail unwinds-nohup "did not outlive its terminal"
    ended unwinds-nohup 143
    grep -q "tidied" "$work/nohup.txt" || fail unwinds-nohup "did not put things back"
}

case_unwinds_asks() {
    start unwinds-asks "$work/unwinds-asks.app" all
    see unwinds-asks "? Name ›"
    type_in unwinds-asks C-c
    ended unwinds-asks 130
    see unwinds-asks "? Name · cancelled"
}

case_unwinds_both() {
    start unwinds-both "$work/unwinds-both.app" both
    see unwinds-both "? Name ›"
    pkill -TERM -f "^$work/unwinds-both.app" || fail unwinds-both "was not running"
    ended unwinds-both 143
    see unwinds-both "? Name · cancelled"
    see unwinds-both "■ Setting up (cancelled)"
}

case_unwinds_deaf() {
    # Work that never listens is cut off once its time is up.
    start unwinds-deaf "$work/unwinds-deaf.app" deaf
    see unwinds-deaf "ℹ busy"
    type_in unwinds-deaf C-c
    ended unwinds-deaf 130
}

case_unwinds_loop() {
    # A script that runs the program in a loop stops with it, because the signal is what ended it.
    ln -f "$work/app" "$work/unwinds-loop.app"
    echo "for turn in 1 2 3; do UNWINDS=1 '$work/unwinds-loop.app' tidy; echo after \$turn; done" > "$work/loop.sh"
    tm new-session -d -s unwinds-loop -x 60 -y 20 "env -u CI TERM=xterm-256color bash -c 'trap : INT; bash $work/loop.sh; echo over; sleep 30'"
    see unwinds-loop "Tidying ·"
    type_in unwinds-loop C-c
    see unwinds-loop "over"
    if screen unwinds-loop | grep -q "after"; then fail unwinds-loop "went on with the loop"; fi
    echo "ok unwinds-loop"
}

cases="asks interrupt terminated plain spinner stopped piped both hanging edits stops unwinds-tidy unwinds-hangup unwinds-nohup unwinds-asks unwinds-both unwinds-deaf unwinds-loop"
# One case by name, or every case, four at a time. tmux starts with the first session, so one that
# only waits comes before them all.
tm new-session -d -s idle "sleep 120"
run_one() {
    case $1 in unwinds-*) UNWINDS=1 ;; *) UNWINDS="" ;; esac
    "case_$(printf %s "$1" | tr - _)" > "$work/$1.log" 2>&1 || : > "$work/$1.failed"
}
set -- ${*:-$cases}
while [ $# -gt 0 ]; do
    batch=""
    for name in "$@"; do
        [ "$(echo "$batch" | wc -w)" -lt 4 ] || break
        batch="$batch $name"
        run_one "$name" &
    done
    wait
    for name in $batch; do
        cat "$work/$name.log"
        shift
    done
done
[ -z "$(find "$work" -name '*.failed')" ]
