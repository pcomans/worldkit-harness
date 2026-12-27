# Makes a cloud machine ready to build a block; tools/cloud-block.mjs runs it on
# each new one. What takes long to make is kept in $1, the mounted drive, so the
# next machine finds it there.
#   cloud-machine.sh <drive> <node version> <asset commit>
set -euo pipefail
drive=$1 node=$2 assets=$3
export HOME=$drive MAMBA_ROOT_PREFIX=$drive/mamba
tools=$(cat "$drive/sent/cloud-machine.sh" "$drive/sent/requirements.txt" <(echo "$node") | sha256sum | cut -c1-16)
if [ "$(cat "$drive/tools" 2>/dev/null)" != "$tools" ]; then
  cd "$drive"
  curl -fsSLO "https://nodejs.org/dist/$node/node-$node-linux-x64.tar.xz"
  curl -fsSL "https://nodejs.org/dist/$node/SHASUMS256.txt" | grep " node-$node-linux-x64.tar.xz\$" | sha256sum -c - > /dev/null
  mkdir -p node && tar xJf "node-$node-linux-x64.tar.xz" -C node --strip-components=1 && rm "node-$node-linux-x64.tar.xz"
  curl -fsSL -o micromamba https://github.com/mamba-org/micromamba-releases/releases/download/2.10.0-1/micromamba-linux-64
  chmod +x micromamba
  ./micromamba create -y -q -p "$drive/env" -c conda-forge python=3.12 osmium-tool=1.19.1 gxx=16.2
  "$drive/env/bin/python" -m pip install -q -r "$drive/sent/requirements.txt"
  echo "$tools" > "$drive/tools"
fi
export PATH=$drive/node/bin:$drive/env/bin:$PATH
[ -d "$drive/assets" ] || git init -q "$drive/assets"
git -C "$drive/assets" cat-file -e "$assets^{commit}" 2>/dev/null || git -C "$drive/assets" fetch -q --depth 1 https://github.com/pcomans/worldkit-assets "$assets"
# The code and the places as they were sent, on the machine itself.
for name in harness places; do git clone -q "$drive/sent/$name.git" "/tmp/$name"; done
cd /tmp/harness && npm ci --no-audit --no-fund --ignore-scripts > /dev/null
# The densest blocks need a little more than the machine's memory, for a few
# minutes. Without this the kernel kills the build.
sudo fallocate -l 16G /spare
sudo chmod 600 /spare
sudo mkswap /spare > /dev/null
sudo swapon /spare
