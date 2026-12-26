import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ContestConfigResponse, PublicIdentity } from '../shared/types';
import {
  ApiError,
  fetchConfig,
  fetchSession,
  previewPatternSecret,
  unlockWithSecret,
  type MyEntryPayload,
} from './api';

const SECRET_STORAGE_KEY = 'hexathon-pattern-secret';
const SESSION_TOKEN_KEY = 'hexathon-session-token';

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, val: string) {
  try {
    if (val) localStorage.setItem(key, val);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

interface SessionContextValue {
  config: ContestConfigResponse | null;
  configLoading: boolean;
  refreshConfig: () => Promise<void>;
  secret: string;
  sessionToken: string;
  identity: PublicIdentity | null;
  myEntry: MyEntryPayload | null;
  reviewsGiven: number;
  unlock: (
    rawSecret: string,
    turnstileToken?: string,
  ) => Promise<{
    identity: PublicIdentity;
    session_token?: string;
    entry: MyEntryPayload | null;
    reviews_given: number;
  }>;
  setBoundSession: (secret: string, identity: PublicIdentity, sessionToken?: string) => void;
  setMyEntry: (entry: MyEntryPayload | null) => void;
  updateRole: (role: PublicIdentity['role']) => void;
  setReviewsGiven: (count: number) => void;
  logout: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<ContestConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [secret, setSecret] = useState(() => readStorage(SECRET_STORAGE_KEY));
  const [sessionToken, setSessionToken] = useState(() => readStorage(SESSION_TOKEN_KEY));
  const [identity, setIdentity] = useState<PublicIdentity | null>(null);
  const [myEntry, setMyEntry] = useState<MyEntryPayload | null>(null);
  const [reviewsGiven, setReviewsGiven] = useState(0);

  const refreshConfig = useCallback(async () => {
    try {
      const data = await fetchConfig();
      setConfig(data);
    } catch (err) {
      console.error('Failed to load contest config:', err);
    } finally {
      setConfigLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  // 优先用服务端签名的 session_token 恢复会话（无需 Turnstile 与重复 PBKDF2）
  useEffect(() => {
    const cachedToken = readStorage(SESSION_TOKEN_KEY);
    const cachedSecret = readStorage(SECRET_STORAGE_KEY);
    if (!cachedToken) return;
    let alive = true;
    fetchSession(cachedToken)
      .then((res) => {
        if (!alive) return;
        setSecret(cachedSecret);
        setSessionToken(cachedToken);
        setIdentity(res.identity);
        setMyEntry(res.entry);
        setReviewsGiven(res.reviews_given);
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 401) {
          writeStorage(SESSION_TOKEN_KEY, '');
          setSessionToken('');
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // 无 session_token 且本地未开启 Turnstile 时，兼容旧缓存自动预览恢复
  useEffect(() => {
    if (configLoading || !config || config.turnstile_site_key) return;
    const cachedToken = readStorage(SESSION_TOKEN_KEY);
    const cachedSecret = readStorage(SECRET_STORAGE_KEY);
    if (cachedToken || !cachedSecret || identity) return;
    let alive = true;
    previewPatternSecret(cachedSecret)
      .then((res) => {
        if (!alive) return;
        setSecret(cachedSecret);
        if (res.exists) {
          if (res.session_token) {
            writeStorage(SESSION_TOKEN_KEY, res.session_token);
            setSessionToken(res.session_token);
          }
          setIdentity(res.identity);
          setMyEntry(res.entry);
          setReviewsGiven(res.reviews_given);
        } else {
          setIdentity({
            id: 0,
            nickname: `#${res.public_sigil_32.slice(0, 6).toUpperCase()}`,
            role: 'contestant',
            qq_bound: false,
            public_sigil_32: res.public_sigil_32,
            sigil_vocab_ver: res.vocab_version,
            created_at: new Date().toISOString(),
          });
          setMyEntry(null);
          setReviewsGiven(0);
        }
      })
      .catch((err) => {
        if (alive && err instanceof ApiError && (err.status === 400 || err.status === 401)) {
          writeStorage(SECRET_STORAGE_KEY, '');
          setSecret('');
        }
      });
    return () => {
      alive = false;
    };
  }, [configLoading, config, identity]);

  const unlock = useCallback(async (rawSecret: string, turnstileToken?: string) => {
    const res = await unlockWithSecret(rawSecret, turnstileToken);
    writeStorage(SECRET_STORAGE_KEY, rawSecret);
    setSecret(rawSecret);
    if (res.session_token) {
      writeStorage(SESSION_TOKEN_KEY, res.session_token);
      setSessionToken(res.session_token);
    }
    setIdentity(res.identity);
    setMyEntry(res.entry);
    setReviewsGiven(res.reviews_given);
    return res;
  }, []);

  const setBoundSession = useCallback(
    (nextSecret: string, nextIdentity: PublicIdentity, nextSessionToken?: string) => {
      writeStorage(SECRET_STORAGE_KEY, nextSecret);
      setSecret(nextSecret);
      if (nextSessionToken !== undefined) {
        writeStorage(SESSION_TOKEN_KEY, nextSessionToken);
        setSessionToken(nextSessionToken);
      }
      setIdentity(nextIdentity);
    },
    [],
  );

  const updateRole = useCallback((role: PublicIdentity['role']) => {
    setIdentity((prev) => (prev ? { ...prev, role } : prev));
  }, []);

  const logout = useCallback(() => {
    writeStorage(SECRET_STORAGE_KEY, '');
    writeStorage(SESSION_TOKEN_KEY, '');
    setSecret('');
    setSessionToken('');
    setIdentity(null);
    setMyEntry(null);
    setReviewsGiven(0);
  }, []);

  return (
    <SessionContext.Provider
      value={{
        config,
        configLoading,
        refreshConfig,
        secret,
        sessionToken,
        identity,
        myEntry,
        reviewsGiven,
        unlock,
        setBoundSession,
        setMyEntry,
        updateRole,
        setReviewsGiven,
        logout,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
