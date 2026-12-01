#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${GITHUB_REPO_URL:-https://github.com/Risad212/hermes-rfp-agent.git}"
BRANCH="${GITHUB_BRANCH:-main}"
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$(mktemp -d "hermes-rfp-push.XXXXXX")"
BACKUP_DIR="$SOURCE_DIR/backups"

cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup EXIT

if ! command -v git >/dev/null 2>&1; then
  echo "Git is required. Install Git and retry."
  exit 1
fi

echo "Cloning $REPO_URL (branch: $BRANCH)..."
git clone --branch "$BRANCH" "$REPO_URL" "$WORK_DIR/repo"
TARGET="$WORK_DIR/repo"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_FILE="$BACKUP_DIR/remote-before-update-$STAMP.tar.gz"
(
  cd "$TARGET"
  tar --exclude='.git' -czf "$BACKUP_FILE" .
)
echo "Backup created: $BACKUP_FILE"

# Overlay the new project onto the existing repository; preserve unrelated remote files.
if command -v rsync >/dev/null 2>&1; then
  rsync -a --exclude='.git/' --exclude='backups/' "$SOURCE_DIR/" "$TARGET/"
else
  (cd "$SOURCE_DIR" && tar --exclude='./.git' --exclude='./backups' -cf - .) | (cd "$TARGET" && tar -xf -)
fi

# Remove the retired Discord-only TypeScript entrypoint; the new Wrangler config uses src/index.js.
rm -f "$TARGET/worker/src/index.ts"
rm -f "$TARGET/.DS_Store"

cd "$TARGET"
git add -A
if git diff --cached --quiet; then
  echo "No changes to commit."
  exit 0
fi

echo
echo "Files staged for update:"
git diff --cached --stat
echo
read -r -p "Commit and push these changes to $BRANCH? [y/N] " CONFIRM
if [[ "$CONFIRM" != "y" && "$CONFIRM" != "Y" ]]; then
  echo "Cancelled. No changes were pushed. Backup remains at $BACKUP_FILE"
  exit 0
fi

GIT_AUTHOR_NAME="$(git config --global user.name || true)"
GIT_AUTHOR_EMAIL="$(git config --global user.email || true)"
if [[ -z "$GIT_AUTHOR_NAME" || -z "$GIT_AUTHOR_EMAIL" ]]; then
  echo "Set your Git identity first, for example:"
  echo '  git config --global user.name "Your Name"'
  echo '  git config --global user.email "your-github-email@example.com"'
  exit 1
fi
git config user.name "$GIT_AUTHOR_NAME"
git config user.email "$GIT_AUTHOR_EMAIL"
git commit -m "Refactor to private Hermes web chat dashboard"
git push origin "HEAD:$BRANCH"
echo "Push completed. Repository: $REPO_URL"
