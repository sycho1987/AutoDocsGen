import fs from "fs";

// Windows 10/11에는 Edge(크로미움 기반)가 기본 내장되어 있으므로, 별도 설치 없이도 PDF 내보내기가 되도록
// 후보 경로에 Edge도 포함한다. macOS/Linux는 일반적인 설치 위치를 후보로 둔다.
const CHROME_CANDIDATES = [
  // Windows
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  // macOS
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  // Linux
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
];
export const CHROME_PATH = process.env.CHROME_PATH ?? CHROME_CANDIDATES.find((p) => fs.existsSync(p));
