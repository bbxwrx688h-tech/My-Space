import { Box, Button, Snackbar, Typography } from '@mui/material';
import { useState } from 'react';
import { endpoints } from '@app/shared/api/endpoints';
import { entrySx, buttonSx } from '@app/shared/ui/layout';
import { Brand, ErrorLine } from '@app/shared/ui/Fields';
import { useAction } from '@app/shared/hooks/useAction';
import { Account } from '@app/features/auth/Account';
import { Login } from '@app/features/auth/Login';
import { Onboarding } from '@app/features/auth/Onboarding';
import { AppShell } from './AppShell';
import { NoticePanel } from './NoticePanel';
import { useAdfsToken } from '../features/auth/hooks/useAdfsToken';
import { useHashRoute } from './hooks/useHashRoute';
import { useWorkspace } from './hooks/useWorkspace';

export function App() {
  const [panel, setPanel] = useState<'account' | 'notices' | null>(null);
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null);
  const [message, setMessage] = useState('');
  const action = useAction();
  const { page, route, navigate } = useHashRoute();
  const { data, error, refresh, saved } = useWorkspace({
    onSaved: () => setMessage('השינויים נשמרו'),
    onUnauthorized: () => setPanel(null),
  });
  const { token: adfsToken, error: adfsTokenError } = useAdfsToken();

  if (data === undefined)
    return (
      <Box component="main" sx={entrySx}>
        <Box component="section">
          <Brand />
          {error ? (
            <>
              <ErrorLine error={error} />
              <Button sx={buttonSx} onClick={refresh}>
                ניסיון חוזר
              </Button>
            </>
          ) : (
            <Typography variant="body1">טוען את סביבת העבודה…</Typography>
          )}
        </Box>
      </Box>
    );
  if (!data)
    return (
      <>
        <ErrorLine error={error} />
        <Login done={refresh} token={adfsToken} tokenError={adfsTokenError} />
      </>
    );
  if (!data.me.site)
    return (
      <>
        <ErrorLine error={error} />
        <Onboarding me={data.me} done={refresh} />
      </>
    );
  const unread = data.notices.filter((n) => !n.seen).length;
  return (
    <>
      <AppShell
        data={data}
        page={page}
        route={route}
        unread={unread}
        error={error}
        saved={saved}
        onNotices={() => setPanel('notices')}
        onAccount={(anchor) => {
          setAccountAnchor(anchor);
          setPanel('account');
        }}
      />
      {panel === 'account' && (
        <Account
          me={data.me}
          anchor={accountAnchor}
          close={() => setPanel(null)}
          logout={async () => {
            await endpoints.auth.logout();
            setPanel(null);
            navigate('home');
            await refresh();
          }}
        />
      )}
      {panel === 'notices' && (
        <NoticePanel
          notices={data.notices}
          error={action.error}
          close={() => setPanel(null)}
          onMarkRead={() => {
            const latestNotice = data.notices[0];
            if (!latestNotice) return;
            void action.run(async () => {
              await endpoints.workspace.markNoticesRead(latestNotice.id);
              await refresh();
            });
          }}
        />
      )}
      <Snackbar
        open={!!message}
        autoHideDuration={2200}
        onClose={() => setMessage('')}
        message={message}
      />
    </>
  );
}
