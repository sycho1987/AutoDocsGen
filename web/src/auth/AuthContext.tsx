import { useEffect, useState, type ReactNode } from "react";
import { api, setToken } from "../api/client";
import type { User } from "../api/types";
import { AuthContext } from "./authState";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<User>("/auth/me")
      .then(setUser)
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  async function login(email: string, password: string) {
    const res = await api.post<{ accessToken: string; user: User }>("/auth/login", { email, password });
    setToken(res.accessToken);
    setUser(await api.get<User>("/auth/me")); // 소속·부서·직책 같은 프로필까지 포함한 현재 사용자 정보
  }

  async function refreshUser() {
    setUser(await api.get<User>("/auth/me"));
  }

  function logout() {
    setToken(null);
    setUser(null);
  }

  return <AuthContext.Provider value={{ user, loading, login, logout, refreshUser }}>{children}</AuthContext.Provider>;
}
