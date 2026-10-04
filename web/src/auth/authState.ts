import { createContext } from "react";
import type { User } from "../api/types";

export interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  /** 서버의 현재 사용자 정보를 다시 읽는다(비밀번호 변경 뒤 안내 표시를 갱신할 때) */
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | undefined>(undefined);
