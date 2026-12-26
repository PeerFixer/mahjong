import React, { useCallback, useEffect, useState } from 'react';
import {
  adminLogin,
  adminLogout,
  fetchAdminAuthStatus,
  setStoredAdminToken,
} from '../../session';
import { BgmManager } from './BgmManager';
import { PresetManager } from './PresetManager';

export interface AdminPageProps {
  onBackToLobby: () => void;
  onPublicDataChanged?: () => void;
}

type AdminTab = 'presets' | 'bgm';

export const AdminPage: React.FC<AdminPageProps> = ({
  onBackToLobby,
  onPublicDataChanged,
}) => {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('presets');

  const checkStatus = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const status = await fetchAdminAuthStatus();
      setAuthRequired(status.authRequired);
      setAuthenticated(status.authenticated || !status.authRequired);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : '无法连接后台鉴权服务，请确认服务端已启动',
      );
      setAuthRequired(true);
      setAuthenticated(false);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setLoginError('请输入管理员口令');
      return;
    }
    setLoggingIn(true);
    setLoginError(null);
    try {
      await adminLogin(password);
      setPassword('');
      setAuthenticated(true);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : '口令错误');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await adminLogout();
    } catch {
      // ignore logout error
    }
    setStoredAdminToken(null);
    setAuthenticated(false);
  };

  const handleUnauthorized = useCallback(() => {
    setStoredAdminToken(null);
    setAuthRequired(true);
    setAuthenticated(false);
    setLoginError('登录已失效，请重新输入管理员口令');
  }, []);

  if (checkingAuth) {
    return (
      <div className="min-h-screen w-full mahjong-felt flex items-center justify-center p-6">
        <div className="px-6 py-4 rounded-2xl bg-slate-950/85 border border-emerald-700/50 text-slate-200 text-sm">
          正在检查后台访问权限...
        </div>
      </div>
    );
  }

  if (authRequired && !authenticated) {
    return (
      <div className="min-h-screen w-full mahjong-felt flex items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md p-6 rounded-2xl bg-slate-950/90 border border-emerald-700/60 shadow-2xl space-y-5"
        >
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-bold text-amber-100">后台管理口令验证</h1>
              <p className="text-xs text-slate-400 mt-0.5">
                服务端已启用管理员口令保护，请输入口令解锁
              </p>
            </div>
            <button
              type="button"
              onClick={onBackToLobby}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
            >
              返回大厅
            </button>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-500/60 text-rose-200 text-xs">
              {loginError}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-emerald-300">管理员口令</label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入 ADMIN_PASSWORD"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none text-sm text-white"
            />
          </div>

          <button
            type="submit"
            disabled={loggingIn}
            className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer transition"
          >
            {loggingIn ? '验证中...' : '解锁后台管理'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full mahjong-felt flex flex-col">
      <header className="w-full px-4 sm:px-6 py-3.5 bg-slate-950/85 border-b border-emerald-800/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-300 font-bold">
            管
          </span>
          <div>
            <h1 className="text-base font-bold text-amber-100">麻将全栈后台管理</h1>
            <p className="text-[11px] text-emerald-300/75">
              玩法预设管理 & 背景音乐 (BGM) 曲库管理
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToLobby}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-700/75 hover:bg-emerald-600 text-white text-xs font-semibold cursor-pointer transition"
          >
            ← 返回游戏大厅
          </button>
          {authRequired && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs cursor-pointer transition"
            >
              退出登录
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Tabs */}
        <div className="inline-flex p-1 rounded-xl bg-slate-950/85 border border-emerald-800/60">
          <button
            type="button"
            onClick={() => setActiveTab('presets')}
            className={`px-5 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition ${
              activeTab === 'presets'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            玩法预设管理
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bgm')}
            className={`px-5 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition ${
              activeTab === 'bgm'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            背景音乐 (BGM) 曲库
          </button>
        </div>

        <div className="p-5 sm:p-6 rounded-2xl bg-slate-950/85 border border-emerald-700/50 shadow-2xl">
          {activeTab === 'presets' ? (
            <PresetManager
              onUnauthorized={handleUnauthorized}
              onChanged={onPublicDataChanged}
            />
          ) : (
            <BgmManager
              onUnauthorized={handleUnauthorized}
              onChanged={onPublicDataChanged}
            />
          )}
        </div>
      </main>
    </div>
  );
};
