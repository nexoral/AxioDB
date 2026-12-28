import React, { useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { HashRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import Titlebar from "./layout/Titlebar";
import Sidebar from "./layout/Sidebar";
import StatusBar from "./layout/StatusBar";
import Welcome from "./pages/Welcome";
import ConnectionHub from "./pages/ConnectionHub";
import Documents from "./pages/Documents";
import Dashboard from "./pages/Dashboard";
import Import from "./pages/Import";
import UserManagement from "./pages/UserManagement";
import ForcePasswordChangeModal from "./components/auth/ForcePasswordChangeModal";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import { useConnectionStore } from "./store/connectionStore";
import { useAuthStore } from "./store/authStore";
import authApi from "./api/authApi";

const MainLayout = ({ children }) => {
  const location = useLocation();

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-slate-50 text-slate-800">
      <Sidebar />
      <main
        key={location.pathname}
        className="relative z-0 flex-1 overflow-hidden bg-slate-50 flex flex-col animate-fadeIn min-w-0"
      >
        {children}
      </main>
    </div>
  );
};

const AppContent = () => {
  const { hasSeenWelcome, setHasSeenWelcome, isConnected, connectionSession, recordLatencySample, getBaseUrl, hydrate, _loaded } = useConnectionStore();
  const { mustChangePassword } = useAuthStore();
  const [showForcePassword, setShowForcePassword] = useState(false);
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);

  // Hydrate store from AxioDB on first render
  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    let active = true;
    const checkForUpdate = window.electronAPI?.checkForUpdate;
    if (!checkForUpdate) return undefined;

    checkForUpdate()
      .then((result) => {
        if (active && result?.available && result.releaseUrl && result.latestVersion) {
          setUpdateInfo(result);
        }
      })
      .catch(() => {
        // Update discovery is optional and must never affect the workspace.
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mustChangePassword) {
      setShowForcePassword(true);
    }
  }, [mustChangePassword]);

  useEffect(() => {
    if (!isConnected) return;
    let active = true;
    let pending = false;
    const baseUrl = getBaseUrl();

    const ping = async () => {
      if (pending) return;
      pending = true;
      try {
        const res = await authApi.ping(baseUrl);
        if (active) recordLatencySample(connectionSession, res.latency);
      } catch {
        if (active) recordLatencySample(connectionSession, null);
      } finally {
        pending = false;
      }
    };

    ping();
    const interval = setInterval(ping, 10000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isConnected, connectionSession, getBaseUrl, recordLatencySample]);

  // Show nothing while hydrating from AxioDB
  if (!_loaded) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-50">
        <div className="text-xs text-slate-400 animate-pulse">Loading…</div>
      </div>
    );
  }

  // First launch: Animated Welcome
  if (!hasSeenWelcome && !welcomeDismissed) {
    return (
      <div className="app-frame">
        <Titlebar updateInfo={updateInfo} />
        <Welcome onGetStarted={(remember) => {
          if (remember) setHasSeenWelcome(true);
          setWelcomeDismissed(true);
        }} />
      </div>
    );
  }

  // Offline: Connection Hub
  if (!isConnected) {
    return (
      <div className="app-frame">
        <Titlebar updateInfo={updateInfo} />
        <ConnectionHub
          onConnected={() => {}}
          onForcePasswordChange={() => setShowForcePassword(true)}
        />
        <ForcePasswordChangeModal
          isOpen={showForcePassword}
          onSuccess={() => setShowForcePassword(false)}
        />
      </div>
    );
  }

  // Connected: Full Native Desktop Workspace
  return (
    <div className="app-frame">
      <Titlebar updateInfo={updateInfo} />

      <ErrorBoundary>
        <MainLayout>
          <Routes>
            <Route path="/" element={<Documents />} />
            <Route path="/metrics" element={<Dashboard />} />
            <Route path="/import" element={<Import />} />
            <Route path="/users" element={<UserManagement />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </MainLayout>
      </ErrorBoundary>

      <StatusBar />

      <ForcePasswordChangeModal
        isOpen={showForcePassword}
        onSuccess={() => setShowForcePassword(false)}
      />
    </div>
  );
};

function App() {
  useEffect(() => {
    const updateFocus = () => { document.documentElement.dataset.windowFocused = String(document.hasFocus()); };
    updateFocus();
    window.addEventListener("focus", updateFocus);
    window.addEventListener("blur", updateFocus);
    return () => {
      window.removeEventListener("focus", updateFocus);
      window.removeEventListener("blur", updateFocus);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}>
      <ErrorBoundary>
        <Router>
          <AppContent />
        </Router>
      </ErrorBoundary>
    </MotionConfig>
  );
}

export default App;
