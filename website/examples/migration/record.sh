# Runs each line of calls.txt and saves the result in a new folder.
mkdir "$1" || exit 1
number=0
while IFS= read -r call || [ -n "$call" ]; do
  number=$((number + 1))
  (eval "$call") > "$1/$number.out" 2> "$1/$number.err" < /dev/null
  printf '%s | exit status %s\n' "$call" "$?" > "$1/$number.status"
done < calls.txt
