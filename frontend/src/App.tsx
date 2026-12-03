import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AuthProvider } from './features/auth/application/AuthProvider'
import { GroupProvider } from './features/group/application/GroupProvider'
import { WalletProvider } from './features/wallet/application/WalletProvider'
import { ToastProvider } from './shared/components/toast/ToastProvider'
import { GuestOnly, RequireAuth } from './shared/components/auth/RouteGuards'
import { CreateGroupPage } from './pages/CreateGroupPage'
import { GroupInvitePage } from './pages/GroupInvitePage'
import { GroupsPage } from './pages/GroupsPage'
import { LoginPage } from './pages/LoginPage'
import { MapPage } from './pages/MapPage'
import { VideoPage } from './pages/VideoPage'
import { SignupPage } from './pages/SignupPage'
import { UploadPage } from './pages/UploadPage'

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/groups" replace />} />
      <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/signup" element={<GuestOnly><SignupPage /></GuestOnly>} />
      <Route path="/groups" element={<RequireAuth><GroupsPage /></RequireAuth>} />
      <Route path="/groups/new" element={<RequireAuth><CreateGroupPage /></RequireAuth>} />
      <Route path="/groups/:groupId/invite" element={<RequireAuth><GroupInvitePage /></RequireAuth>} />
      <Route path="/video" element={<Navigate to="/diary" replace />} />
      <Route path="/map" element={<RequireAuth><MapPage /></RequireAuth>} />
      <Route path="/diary" element={<RequireAuth><VideoPage /></RequireAuth>} />
      <Route path="/upload" element={<RequireAuth><UploadPage /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <GroupProvider>
          <ToastProvider>
            <WalletProvider>
              <AppRoutes />
            </WalletProvider>
          </ToastProvider>
        </GroupProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
