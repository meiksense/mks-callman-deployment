#!/usr/bin/env bash
# Build an airgap bundle for the Helm deployment: the signed chart + every image
# the chart references, saved into one tarball you can carry into an offline network.
#
#   scripts/helm-airgap-bundle.sh [--platform linux/amd64] [-o OUT_DIR]
#
# Run from a checkout of the release tag, on an internet-connected host that is
# logged in to registry.meiksense.com (docker login and helm registry login,
# user 'robot$<your-company>'). Needs docker, helm and cosign. Versions are read
# from the chart: version, appVersion (= CALLMAN_VERSION) and admin.image.tag
# (empty = the same version). The Callman images and the chart are checked
# against cosign.pub before they go into the bundle.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
chart_dir="$here/helm/callman"
platform="linux/amd64"
out_dir="$here/dist"

while [ $# -gt 0 ]; do
  case "$1" in
    --platform) platform="$2"; shift 2 ;;
    -o|--out) out_dir="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

command -v helm >/dev/null || { echo "helm is required" >&2; exit 1; }
command -v docker >/dev/null || { echo "docker is required" >&2; exit 1; }
command -v cosign >/dev/null || { echo "cosign is required (https://docs.sigstore.dev/cosign/system_config/installation/)" >&2; exit 1; }

cosign_key="$here/cosign.pub"
chart_ref="oci://registry.meiksense.com/callman/charts/callman"
[ -f "$cosign_key" ] || { echo "cosign.pub not found in $here" >&2; exit 1; }

chart_version="$(awk '/^version:/ {print $2}' "$chart_dir/Chart.yaml")"
app_version="$(awk '/^appVersion:/ {gsub(/"/,"",$2); print $2}' "$chart_dir/Chart.yaml")"
admin_version="$(awk '/tag:/ && seen {gsub(/"/,"",$2); print $2; exit} /^admin:/ {seen=1}' "$chart_dir/values.yaml")"
admin_version="${admin_version:-$app_version}"  # "" = the chart's appVersion

# The storage gateway needs no entry: it runs from callman-backend with a
# different command, which is why it earned no image of its own.
signed_images=(
  "registry.meiksense.com/callman/callman-backend:${app_version}"
  "registry.meiksense.com/callman/callman-ui-runner:${app_version}"
  "registry.meiksense.com/callman/callman-onprem-admin:${admin_version}"
)
# The bundled stores come from Docker Hub as they are; they carry no Callman signature.
images=("${signed_images[@]}" "mongo:7" "redis:7-alpine")

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$out_dir"

echo "==> chart callman-${chart_version} (app ${app_version}, admin ${admin_version}), platform ${platform}"

for image in "${signed_images[@]}"; do
  echo "==> cosign verify ${image}"
  cosign verify --key "$cosign_key" "$image" >/dev/null
done

echo "==> chart ${chart_ref} ${chart_version}"
cosign verify --key "$cosign_key" "${chart_ref#oci://}:${chart_version}" >/dev/null
helm pull "$chart_ref" --version "$chart_version" -d "$stage" >/dev/null
[ -f "$stage/callman-${chart_version}.tgz" ] || { echo "helm pull did not write callman-${chart_version}.tgz" >&2; exit 1; }

for image in "${images[@]}"; do
  echo "==> pull ${image}"
  docker pull --platform "$platform" "$image" >/dev/null
done

echo "==> save images.tar"
docker save "${images[@]}" -o "$stage/images.tar"

{
  echo "chart: callman-${chart_version}.tgz"
  echo "platform: ${platform}"
  echo "images:"
  for image in "${images[@]}"; do echo "  - ${image}"; done
} > "$stage/manifest.yaml"

cp "$here/scripts/helm-airgap-load.sh" "$stage/"
(cd "$stage" && shasum -a 256 images.tar "callman-${chart_version}.tgz" > checksums.sha256)

bundle="$out_dir/callman-helm-airgap-${app_version}.tar.gz"
tar -czf "$bundle" -C "$stage" .
echo "==> $bundle"
echo "Carry the bundle into the offline network and run helm-airgap-load.sh there (see docs/HELM-INSTALL.md)."
