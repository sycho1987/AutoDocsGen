import { describe, expect, it } from "vitest";
import { decodeSource, extractCode, langOf } from "../src/services/codeReader";

// 소스 코드에서 함수·변수를 뽑는다(SDD 함수설명 표). 이름·형식은 AI가 아니라 여기서 정한다.
const read = (name: string, text: string) => extractCode([{ name, text }]).items;
const brief = (items: ReturnType<typeof read>) => items.map((i) => `${i.kind} ${i.type} ${i.name}`);

describe("소스 코드의 함수·변수", () => {
  it("C: 정의·원형·전역 변수, 전처리와 주석·문자열 속 괄호는 무시한다", () => {
    const items = read(
      "track.c",
      `#include <stdio.h>
#define MAX(a,b) ((a) > (b) ? (a) : (b)) \\
  { unused }
typedef struct { int id; double pos[3]; } Track;
static int g_count = 0, *g_last; /* 표적 수 */
const char *names[] = { "a{", "b" };
void (*on_update)(int);
int prototype_only(int x);
/**
 * @brief 표적을 등록한다.
 * @param t 표적
 */
static int add_track(const Track *t) { if (t) { printf("} {"); } return 0; } // }
#if 0
int dead(void) { return 0; }
#else
unsigned long
alive(void)
{
  for (;;) { while (1) {} }
}
#endif
struct Track *find(int id) { return NULL; }
#ifdef A
int both(int a) {
#else
int both(long a) {
#endif
  return 1; }
int main(void) { return 0; }
`
    );
    expect(brief(items)).toEqual([
      "변수 int Track.id", "변수 double[3] Track.pos", "변수 int g_count", "변수 int* g_last", "변수 const char* [] names", "변수 void (*)() on_update",
      "함수 int prototype_only()", "함수 int add_track()", "함수 unsigned long alive()", "함수 struct Track* find()", "함수 int both()", "함수 int main()",
    ]);
    expect(items.find((i) => i.name === "add_track()")!.comment).toBe("표적을 등록한다.");
    expect(items.find((i) => i.name === "g_count")!.comment).toBe("표적 수");
    expect(items.find((i) => i.name === "alive()")!.code).toContain("while (1)");
  });

  it("C++: 클래스 안팎의 정의를 하나로 합치고, 생성자·연산자·템플릿을 읽는다", () => {
    const h = `#pragma once
namespace radar {
class Filter : public Base<int> {
 public:
  explicit Filter(int n) : size_{n}, gain_(1.0) { init(); }
  virtual ~Filter();
  /// 평균을 구한다
  double mean(const std::vector<double>& v, int skip = 0) const;
  bool operator==(const Filter& o) const { return true; }
  std::map<int, std::string> table() const noexcept { return {}; }
 private:
  Q_OBJECT
  int size_ = 0;  ///< 창 크기
  std::map<int, double> cache_;
};
}`;
    const cpp = `#include "filter.h"
using namespace std;
namespace radar {
Filter::~Filter() {}
double Filter::mean(const std::vector<double>& v, int skip) const { auto f = [](int x) { return x; }; return f(1); }
template <typename T, class U = std::vector<T>>
T clamp(T a, T b) { return a < b ? a : b; }
const char* kName = R"(a } ; {)";
}`;
    const { items } = extractCode([{ name: "filter.h", text: h }, { name: "filter.cpp", text: cpp }]);
    expect(brief(items)).toEqual([
      "변수 int Filter::size_", "변수 std::map<int, double> Filter::cache_", "변수 const char* kName",
      "함수 - Filter::Filter()", "함수 bool Filter::operator==()", "함수 std::map<int, std::string> Filter::table()",
      "함수 - Filter::~Filter()", "함수 double Filter::mean()", "함수 T clamp()",
    ]);
    expect(items.find((i) => i.name === "Filter::mean()")!.comment).toBe("평균을 구한다");
    expect(items.find((i) => i.name === "Filter::size_")!.comment).toBe("창 크기");
  });

  it("C#: 속성·식 본문·특성·제네릭", () => {
    const items = read(
      "Service.cs",
      `using System;
namespace App.Core
{
    [Serializable]
    public sealed class TrackService<T> : IService where T : class
    {
        private readonly Dictionary<string, int> _map = new Dictionary<string, int> { { "a", 1 } };
        public int Count { get; private set; } = 3;
        public string Path => @"C:\\";
        public TrackService(int n) : base(n) { }
        /// <summary>표적을 찾는다.</summary>
        [Obsolete("x")]
        public async Task<T> FindAsync(int id) { await Task.Delay(1); return null; }
        private static int Twice(int x) => x * 2;
        enum Mode { A, B }
    }
    interface IService { void Run(); }
}`
    );
    expect(brief(items)).toEqual([
      "변수 Dictionary<string, int> TrackService._map", "변수 int TrackService.Count", "변수 string TrackService.Path",
      "함수 - TrackService.TrackService()", "함수 Task<T> TrackService.FindAsync()", "함수 int TrackService.Twice()", "함수 void IService.Run()",
    ]);
    expect(items.find((i) => i.name.includes("Find"))!.comment).toBe("표적을 찾는다.");
  });

  it("Java: 애너테이션·제네릭 메서드·정적 초기화·안쪽 클래스", () => {
    const items = read(
      "Svc.java",
      `package a.b;
import java.util.*;
@Service("x{")
public class Svc extends Base implements Runnable {
  private static final Map<String, List<Integer>> CACHE = new HashMap<>();
  static { CACHE.put("a", null); }
  @Override public void run() { new Thread(() -> { }).start(); }
  public static <T extends Comparable<T>> T max(List<T> list) throws IOException { return null; }
  protected abstract int size();
  static class Inner { int v; Inner() {} }
}`
    );
    expect(brief(items)).toEqual([
      "변수 Map<String, List<Integer>> Svc.CACHE", "변수 int Svc.Inner.v",
      "함수 void Svc.run()", "함수 T Svc.max()", "함수 int Svc.size()", "함수 - Svc.Inner.Inner()",
    ]);
  });

  it("Python: 형식 표기·설명글·인스턴스 변수, 함수 안의 함수는 뺀다", () => {
    const items = read(
      "a.py",
      `LIMIT: int = 3
TABLE = {
  "k": 1,
}
def outer(a,
          b=(1, 2)) -> dict[str, int]:
    """표적을 묶는다.

    Args: a
    """
    def inner(): pass
    x = 1
    return {}

class Radar(Base):
    mode = "a"
    def __init__(self):
        self.gain: float = 1.0
        self.gain = 2
        self.n = 1
    @property
    async def scan(self): return "def fake(): pass"
if __name__ == "__main__":
    z = 1
`
    );
    expect(brief(items)).toEqual([
      "변수 int LIMIT", "변수 - TABLE", "변수 - Radar.mode", "변수 float Radar.gain", "변수 - Radar.n",
      "함수 dict[str, int] outer()", "함수 - Radar.__init__()", "함수 - Radar.scan()",
    ]);
    expect(items.find((i) => i.name === "outer()")!.comment).toBe("표적을 묶는다.");
  });

  it("EUC-KR 파일을 읽고, 깨진 코드·큰 파일에도 멈추지 않는다", () => {
    expect(decodeSource(Buffer.from([0xc7, 0xa5, 0xc0, 0xfb]))).toBe("표적");
    expect([langOf("A.CPP"), langOf("x.ts")]).toEqual(["cpp", null]);
    const t = Date.now();
    for (const bad of ["{".repeat(50_000), "(".repeat(50_000), "int a(".repeat(20_000), "a ".repeat(200_000) + "{", "template<".repeat(20_000), "int x = {".repeat(20_000), "class A {".repeat(5000), "/* ".repeat(50_000)]) for (const f of ["a.cpp", "a.cs", "a.java", "a.py"]) read(f, bad);
    expect(Date.now() - t).toBeLessThan(15_000);
  });

  it("Python: 따옴표로 쓴 형식과 줄을 이어 쓴 함수 머리를 읽는다", () => {
    const items = read("a.py", 'console: Optional["Console"] = None\nmode: Literal["a", "b"]\ndef f(x) \\\n    -> int:\n    """값을 센다."""\n');
    expect(brief(items)).toEqual(['변수 Optional["Console"] console', '변수 Literal["a", "b"] mode', "함수 int f()"]);
    expect(items.at(-1)).toMatchObject({ name: "f()", comment: "값을 센다." });
  });
});
