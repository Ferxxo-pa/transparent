import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useGame } from './contexts/GameContext';
import { PrivyWalletProvider } from './contexts/PrivyContext';
import { GameProvider } from './contexts/GameContext';
import { WalletBridge } from './components/WalletBridge';
// WalletHeader removed from global render — each page handles its own top bar
// WalletDrawer is triggered from individual page wallet chips
import { ErrorBoundary } from './components/ErrorBoundary';
import { Background } from './components/Background';
import { AgeGate } from './components/AgeGate';
import { GameRefreshBanner } from './components/GameRefreshBanner';
import { HomePage } from './pages/HomePage';
import { JoinGamePage } from './pages/JoinGamePage';
import { CreateGamePage } from './pages/CreateGamePage';
import { GameCreatedPage } from './pages/GameCreatedPage';
import { WaitingRoomPage } from './pages/WaitingRoomPage';
import { GamePlayPage } from './pages/GamePlayPage';
import { GameOverPage } from './pages/GameOverPage';
import { WaitlistPage } from './pages/WaitlistPage';
import { HowToPlayPage } from './pages/HowToPlayPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { CardClaimPage } from './pages/CardClaimPage';

export const pageVariants = {
  initial: { opacity: 0, y: 28, scale: 0.97 },
  in:      { opacity: 1, y: 0,  scale: 1    },
  out:     { opacity: 0, y: -20, scale: 0.97 },
};

export const pageTransition = { type: 'spring' as const, stiffness: 320, damping: 30 };

export const PageWrap = ({ children }: { children: React.ReactNode }) => (
  <motion.div
    variants={pageVariants} initial="initial" animate="in" exit="out"
    transition={pageTransition}
    style={{ width: '100%', height: '100dvh', minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
  >
    {children}
  </motion.div>
);

function GameRedirect() {
  const { gameState } = useGame();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const skip = (location.state as { skipGameRedirect?: boolean } | null)?.skipGameRedirect;
    if (!gameState || location.pathname !== '/' || skip) return;
    if (gameState.gameStatus === 'playing') navigate('/game', { replace: true });
    else if (gameState.gameStatus === 'gameover') navigate('/gameover', { replace: true });
    else if (gameState.gameStatus === 'waiting') navigate('/waiting', { replace: true });
  }, [gameState, location.pathname, location.state, navigate]);

  return null;
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <>
      <GameRedirect />
      <AnimatePresence mode="popLayout">
        <Routes location={location} key={location.pathname}>
          <Route path="/"         element={<PageWrap><HomePage /></PageWrap>} />
          <Route path="/join"     element={<PageWrap><JoinGamePage /></PageWrap>} />
          <Route path="/join/:code" element={<PageWrap><JoinGamePage /></PageWrap>} />
          <Route path="/create"   element={<PageWrap><CreateGamePage /></PageWrap>} />
          <Route path="/created"  element={<PageWrap><GameCreatedPage /></PageWrap>} />
          <Route path="/waiting"  element={<PageWrap><WaitingRoomPage /></PageWrap>} />
          <Route path="/game"     element={<PageWrap><GamePlayPage /></PageWrap>} />
          <Route path="/gameover" element={<PageWrap><GameOverPage /></PageWrap>} />
          <Route path="/waitlist" element={<PageWrap><WaitlistPage /></PageWrap>} />
          <Route path="/login"    element={<PageWrap><HomePage /></PageWrap>} />
          <Route path="/how-to-play" element={<PageWrap><HowToPlayPage /></PageWrap>} />
          <Route path="/c" element={<PageWrap><CardClaimPage /></PageWrap>} />
          <Route path="/c/:cardToken" element={<PageWrap><CardClaimPage /></PageWrap>} />
          <Route path="*"         element={<PageWrap><NotFoundPage /></PageWrap>} />
        </Routes>
      </AnimatePresence>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <PrivyWalletProvider>
        <GameProvider>
          <WalletBridge />
          <Router>
            <AgeGate>
              <Background />
              <GameRefreshBanner />
              <AnimatedRoutes />
            </AgeGate>
          </Router>
        </GameProvider>
      </PrivyWalletProvider>
    </ErrorBoundary>
  );
}

export default App;
