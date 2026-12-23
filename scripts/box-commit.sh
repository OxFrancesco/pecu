# Commits everything on the box: bash scripts/box-commit.sh "message"
cd /data/home/work/poof
[ -n "$(git config user.email)" ] || { git config user.name "Francesco Oddo"; git config user.email "OxFrancesco@users.noreply.github.com"; }
git add -A
git commit -q -m "$1

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
git log --oneline -1
