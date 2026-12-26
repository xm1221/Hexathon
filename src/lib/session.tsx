import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ContestConfigResponse, PublicIdentity } from '../shared/types';
import {
  fetchConfig,
  previewPatternSecret,
  unlockWithSecret,
  type MyEntryPayload,
} from './api';

const SECRET_STORAGE_KEY = 'hexathon-pattern-secret';

function readCachedSecret(): string {
  try {
    return localStorage.getItem(SECRET_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeCachedSecret(val: string) {
  try {
    if (val) localStorage.setItem(SECRET_STORAGE_KEY, val);
    else localStorage.removeItem(SECRET_STORAGE_KEY);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

interface SessionContextValue {
  config: ContestConfigResponse | null;
  configLoading: boolean;
  refreshConfig: () => Promise<void>;
  secret: string;
  identity: PublicIdentity | null;
  myEntry: MyEntryPayload | null;
  reviewsGiven: number;
  unlock: (rawSecret: string) => Promise<{
    identity: PublicIdentity;
    entry: MyEntryPayload | null;
    reviews_given: number;
  }>;
  setBoundSession: (secret: string, identity: PublicIdentity) => void;
  setMyEntry: (entry: MyEntryPayload | null) => void;
  updateRole: (role: PublicIdentity['role']) => void;
  setReviewsGiven: (count: number) => void;
  logout: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<ContestConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [secret, setSecret] = useState('');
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

  // 启动时自动从浏览器 localStorage 恢复缓存的图案密钥与会话
  useEffect(() => {
    const cached = readCachedSecret();
    if (!cached) return;
    let alive = true;
    previewPatternSecret(cached)
      .then((res) => {
        if (!alive) return;
        setSecret(cached);
        if (res.exists) {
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
      .catch(() => {
        // 缓存密钥无效时静默清理
        if (alive) writeCachedSecret('');
      });
    return () => {
      alive = false;
    };
  }, []);

  const unlock = useCallback(async (rawSecret: string) => {
    const res = await unlockWithSecret(rawSecret);
    writeCachedSecret(rawSecret);
    setSecret(rawSecret);
    setIdentity(res.identity);
    setMyEntry(res.entry);
    setReviewsGiven(res.reviews_given);
    return res;
  }, []);

  const setBoundSession = useCallback((nextSecret: string, nextIdentity: PublicIdentity) => {
    writeCachedSecret(nextSecret);
    setSecret(nextSecret);
    setIdentity(nextIdentity);
  }, []);

  const updateRole = useCallback((role: PublicIdentity['role']) => {
    setIdentity((prev) => (prev ? { ...prev, role } : prev));
  }, []);

  const logout = useCallback(() => {
    writeCachedSecret('');
    setSecret('');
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
