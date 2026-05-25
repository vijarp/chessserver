import { useState, useEffect } from 'react';
import { activeSupabase } from './supabase';
import Lobby from './components/Lobby';
import GameRoom from './components/GameRoom';

function App() {
  const [currentUser, setCurrentUser] = useState<{ id: string; username: string; rating: number } | null>(null);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    let resolved = false;

    // Check initial session
    activeSupabase.auth.getSession().then(({ data }: { data: any }) => {
      const session = data?.session;
      if (session?.user) {
        // Safe timeout: if query takes too long, boot with fallback metadata
        const bootTimeout = setTimeout(() => {
          if (!resolved) {
            console.warn('Boot profile query timed out, falling back to local session metadata.');
            setCurrentUser({
              id: session.user.id,
              username: session.user.user_metadata?.username || 'Guest',
              rating: 1500,
            });
            setAuthLoading(false);
            resolved = true;
          }
        }, 1500);

        // Fetch matching profile rating
        activeSupabase
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .single()
          .then(({ data: profile }: { data: any }) => {
            clearTimeout(bootTimeout);
            if (!resolved) {
              if (profile) {
                setCurrentUser({
                  id: profile.id,
                  username: profile.username,
                  rating: profile.rating,
                });
              } else {
                setCurrentUser({
                  id: session.user.id,
                  username: session.user.user_metadata?.username || 'Guest',
                  rating: 1500,
                });
              }
              setAuthLoading(false);
              resolved = true;
            }
          })
          .catch(() => {
            clearTimeout(bootTimeout);
            if (!resolved) {
              setCurrentUser({
                id: session.user.id,
                username: session.user.user_metadata?.username || 'Guest',
                rating: 1500,
              });
              setAuthLoading(false);
              resolved = true;
            }
          });
      } else {
        setAuthLoading(false);
      }
    });

    // Listen for auth events
    const { data: { subscription } } = activeSupabase.auth.onAuthStateChange((event: string, session: any) => {
      if (event === 'SIGNED_IN' && session?.user) {
        activeSupabase
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .single()
          .then(({ data: profile }: { data: any }) => {
            if (profile) {
              setCurrentUser({
                id: profile.id,
                username: profile.username,
                rating: profile.rating,
              });
            }
          });
      } else if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        setActiveGameId(null);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  if (authLoading) {
    return (
      <div
        style={{
          display: 'flex',
          height: '100vh',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--bg-primary)',
          color: 'var(--text-bright)',
          fontFamily: 'var(--font-sans)',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              border: '3px solid var(--border-color)',
              borderTopColor: 'var(--accent)',
              borderRadius: '50%',
              margin: '0 auto 12px auto',
              animation: 'pulseCheck 1.5s infinite',
            }}
          />
          <h3>Loading Chess Portal...</h3>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        backgroundColor: 'var(--bg-primary)',
      }}
    >
      {/* Main Content Area */}
      <main
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          justifyContent: 'center',
        }}
      >
        {activeGameId && currentUser ? (
          <GameRoom
            gameId={activeGameId}
            currentUser={currentUser}
            onLeaveGame={() => setActiveGameId(null)}
          />
        ) : (
          <Lobby
            currentUser={currentUser}
            setCurrentUser={setCurrentUser}
            onEnterGame={(gameId) => setActiveGameId(gameId)}
          />
        )}
      </main>

      {/* SEO / Accessibility Footer */}
      <footer
        style={{
          textAlign: 'center',
          padding: '16px',
          fontSize: '0.8rem',
          color: 'var(--text-muted)',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-secondary)',
        }}
      >
        <p>© 2026 Chess Portal. Built for professional real-time match play.</p>
      </footer>
    </div>
  );
}

export default App;
