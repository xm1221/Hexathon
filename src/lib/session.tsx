import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ContestConfigResponse, PublicIdentity } from '../shared/types';
import {
  fetchConfig,
  unlockWithSecret,
  type MyEntryPayload,
} from './api';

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
  // 私钥仅留存于内存 state，不写入 localStorage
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

  const unlock = useCallback(async (rawSecret: string) => {
    const res = await unlockWithSecret(rawSecret);
    setSecret(rawSecret);
    setIdentity(res.identity);
    setMyEntry(res.entry);
    setReviewsGiven(res.reviews_given);
    return res;
  }, []);

  const setBoundSession = useCallback((nextSecret: string, nextIdentity: PublicIdentity) => {
    setSecret(nextSecret);
    setIdentity(nextIdentity);
  }, []);

  const updateRole = useCallback((role: PublicIdentity['role']) => {
    setIdentity((prev) => (prev ? { ...prev, role } : prev));
  }, []);

  const logout = useCallback(() => {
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
