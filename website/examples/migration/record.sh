# Runs each call in calls.txt and saves the result in a new folder.
mkdir "$1" || exit 1
number=0
while IFS= read -r call; do
  number=$((number + 1))
  eval "rail $call" > "$1/$number.out" 2> "$1/$number.err" < /dev/null
  echo "rail $call | exit status $?" > "$1/$number.status"
done < calls.txt
