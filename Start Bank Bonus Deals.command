#!/bin/bash
# Double-click to start Bank Bonus Deals on this Mac.
# Keep this window open while you use the app. Close it (or press Control-C) to stop.
# Everything stays on this Mac: the app only listens to this computer, and your data
# is the file data/app.db in this folder.

cd "$(dirname "$0")" || exit 1
PORT=3000
URL="http://localhost:$PORT"
NODE_VERSION="v26.15.1"
SHA_ARM64="61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515"
SHA_X64="e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32"

echo ""
echo "  Bank Bonus Deals"
echo "  ----------------"

# Already running? Just open it.
if curl -s -o /dev/null "$URL/api/me"; then
  echo "  Already running. Opening $URL"
  open "$URL"
  exit 0
fi

# Use Node already on this Mac if it's new enough (22.13+), otherwise a private copy in this folder.
NODE=""
if command -v node >/dev/null 2>&1; then
  if node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null; then
    NODE="$(command -v node)"
  fi
fi

if [ -z "$NODE" ]; then
  case "$(uname -m)" in
    arm64) ARCH="arm64"; SHA="$SHA_ARM64" ;;
    *)     ARCH="x64";   SHA="$SHA_X64" ;;
  esac
  DIR=".runtime/node-$NODE_VERSION-darwin-$ARCH"
  if [ ! -x "$DIR/bin/node" ]; then
    echo "  First run: downloading Node.js $NODE_VERSION from nodejs.org (about 50 MB, one time only)..."
    mkdir -p .runtime
    TGZ=".runtime/node.tar.gz"
    if ! curl -fL --progress-bar -o "$TGZ" "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-darwin-$ARCH.tar.gz"; then
      echo "  Download failed. Check your internet connection and double-click again."
      read -r -p "  Press Return to close." _; exit 1
    fi
    GOT="$(shasum -a 256 "$TGZ" | awk '{print $1}')"
    if [ "$GOT" != "$SHA" ]; then
      echo "  The download didn't match the official checksum, so it was not used."
      rm -f "$TGZ"; read -r -p "  Press Return to close." _; exit 1
    fi
    tar -xzf "$TGZ" -C .runtime && rm -f "$TGZ"
    echo "  Node.js ready."
  fi
  NODE="$DIR/bin/node"
fi

echo "  Starting... the app will open in your browser at $URL"
echo "  Keep this window open while you use it. Close it to stop."
echo ""
( sleep 1.5; open "$URL" ) &
# Newer deal list in Downloads? (a file named bank-bonus-deals-update*.json) Use it.
"$NODE" -e '
const fs = require("fs"), path = require("path"), dl = path.join(require("os").homedir(), "Downloads");
let cur = 0; try { cur = Number(JSON.parse(fs.readFileSync("seed/deals.json", "utf8")).version) || 0; } catch {}
let files = []; try { files = fs.readdirSync(dl).filter((f) => /^bank-bonus-deals-update.*\.json$/.test(f)); } catch {}
for (const f of files) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dl, f), "utf8"));
    if (Number(j.version) > cur && Array.isArray(j.deals)) { fs.writeFileSync("seed/deals.json", JSON.stringify(j, null, 1)); cur = Number(j.version); console.log("  Loaded newer deals from " + f); }
  } catch {}
}' 2>/dev/null

PORT=$PORT exec "$NODE" --disable-warning=ExperimentalWarning server.js
