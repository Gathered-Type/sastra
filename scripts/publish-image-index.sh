#!/usr/bin/env bash
# The native builders push untagged indexes. Check both before moving any tags.
set -euo pipefail
: "${IMAGE:?}" "${TAGS:?}" "${RUNNER_TEMP:?}" "${GITHUB_OUTPUT:?}"

sources=()
for arch in amd64 arm64; do
  digest=$(cat "$RUNNER_TEMP/digests/$arch")
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "Invalid $arch digest" >&2; exit 1; }
  sources+=("$IMAGE@$digest")
done
tags=()
while IFS= read -r tag; do
  [[ -n $tag ]] || continue
  [[ $tag == "$IMAGE:"* ]] || { echo "Unexpected image tag" >&2; exit 1; }
  tags+=(-t "$tag")
done <<< "$TAGS"
(( ${#tags[@]} > 0 ))

# Check the merged index, including the link from each attestation to its image.
index=$(docker buildx imagetools create --dry-run "${tags[@]}" "${sources[@]}")
attestations=$(jq -er '
  [.manifests[] | select(.platform.os == "linux")] as $images |
  [.manifests[] | select(.annotations["vnd.docker.reference.type"] == "attestation-manifest")] as $proofs |
  if (.manifests | length) == 4 and
     ($images | map(.platform.architecture) | sort) == ["amd64", "arm64"] and
     ($images | map(.digest) | sort) == ($proofs | map(.annotations["vnd.docker.reference.digest"]) | sort)
  then $proofs[].digest
  else error("Expected Linux amd64 and arm64 with one attestation manifest each")
  end
' <<< "$index")

while IFS= read -r proof; do
  docker buildx imagetools inspect --raw "$IMAGE@$proof" |
    jq -e '
      [.layers[].annotations["in-toto.io/predicate-type"]] |
      if any(. == "https://spdx.dev/Document") and any(strings | startswith("https://slsa.dev/provenance/"))
      then true else error("Missing SBOM or provenance") end
    ' > /dev/null
done <<< "$attestations"

# Use the digest returned by this push, even if another release advances latest.
docker buildx imagetools create --metadata-file "$RUNNER_TEMP/index.json" "${tags[@]}" "${sources[@]}"
digest=$(jq -er '."containerimage.descriptor".digest' "$RUNNER_TEMP/index.json")
[[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
echo "digest=$digest" >> "$GITHUB_OUTPUT"
