#!/usr/bin/env bash
# rhwp(HWP/HWPX 읽기·렌더링 도구, MIT)의 명령줄 실행 파일을 내려받아 server/tools/ 아래에 설치한다.
#  - 서버 코드에는 포함되지 않는 선택 도구다(한글 문서 가져오기, HWPX 검증 시험). 설치하지 않아도 나머지 기능은 모두 동작한다.
#  - 인터넷이 되는 PC에서 한 번 실행한다. 폐쇄망에는 server/tools/rhwp-버전/ 폴더를 그대로 옮겨 놓으면 된다(Windows는 .zip을 직접 받아 풀어 같은 위치에 둔다).
#  - 내려받은 파일은 릴리스의 SHA256SUMS와 대조한다.
# 사용: ./scripts/install_rhwp.sh [버전, 기본 v0.8.7]   (gh CLI 필요)
set -euo pipefail
VERSION="${1:-v0.8.7}"
cd "$(dirname "$0")/.."
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) PLATFORM="macos-aarch64" ;;
  Darwin-x86_64) PLATFORM="macos-x86_64" ;;
  Linux-x86_64) PLATFORM="linux-x86_64" ;;
  Linux-aarch64) PLATFORM="linux-aarch64" ;;
  *) echo "이 플랫폼은 자동 설치를 지원하지 않습니다. https://github.com/edwardkim/rhwp/releases 에서 받아 server/tools/rhwp-$VERSION/rhwp/ 에 두세요." >&2; exit 1 ;;
esac
DEST="tools/rhwp-${VERSION}"
ASSET="rhwp-${VERSION}-${PLATFORM}.tar.gz"
mkdir -p "$DEST"
cd "$DEST"
gh release download "$VERSION" -R edwardkim/rhwp -p "$ASSET" -p SHA256SUMS.txt --clobber
EXPECTED="$(grep " ${ASSET}\$" SHA256SUMS.txt | awk '{print $1}')"
ACTUAL="$(shasum -a 256 "$ASSET" | awk '{print $1}')"
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "SHA-256이 맞지 않아 설치를 중단합니다(기대 ${EXPECTED:-없음}, 실제 $ACTUAL)." >&2
  rm -f "$ASSET"
  exit 1
fi
tar xzf "$ASSET"
xattr -dr com.apple.quarantine rhwp 2>/dev/null || true
./rhwp/rhwp info --help >/dev/null 2>&1 || true
echo "설치했습니다: $(pwd)/rhwp/rhwp ($VERSION). 서버를 다시 시작하면 한글 문서 가져오기를 쓸 수 있습니다."
