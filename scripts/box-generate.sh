# The key comes in on stdin and is never written down. Each app runs detached and logs to test-output/<name>.log.
read -r OPENROUTER_API_KEY; export OPENROUTER_API_KEY
cd /data/home/work/poof; mkdir -p test-output; rm -f test-output/*.log
go() { setsid nohup bun scripts/generate.ts "$1" "$2" > "test-output/$1.log" 2>&1 < /dev/null & }
go padel "Padel tournament tonight, 8 of us, random pairs each round, everyone enters scores and we see a live ranking"
go jukebox "House party jukebox: people suggest songs and vote, the top one is next, I mark it as played"
go trip "Weekend in the mountains with 6 friends: who brings what, who drives with how many seats, and shared expenses with who owes who"
go quiz "New Year's Eve game: everyone writes one secret thing they did in 2026, then we guess who wrote each one, with points"
echo started
