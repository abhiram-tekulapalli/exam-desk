import React, { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { fetchPlatformSettings } from '../../services/firestoreService';

export function StudentLayout() {
  const { studentProfile, signOutUser } = useAuth();
  const [allowLeaderboard, setAllowLeaderboard] = useState(true);

  useEffect(() => {
    fetchPlatformSettings()
      .then((s) => setAllowLeaderboard(s.allowStudentLeaderboard !== false))
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex flex-col">
      <header className="h-16 border-b border-neutral-200 px-6 lg:px-10 flex items-center justify-between gap-8 bg-white sticky top-0 z-30">
        <NavLink
          to="/student"
          className="text-base font-semibold tracking-tight font-display whitespace-nowrap shrink-0"
        >
          ExamDesk
        </NavLink>

        <nav className="flex items-center gap-6 text-sm font-medium text-neutral-600 overflow-x-auto">
          <NavLink
            to="/student"
            end
            className={({ isActive }) =>
              `whitespace-nowrap shrink-0 transition-colors ${
                isActive ? 'text-neutral-950 underline underline-offset-8' : 'hover:text-neutral-950'
              }`
            }
          >
            Assessments
          </NavLink>
          <NavLink
            to="/student/results"
            className={({ isActive }) =>
              `whitespace-nowrap shrink-0 transition-colors ${
                isActive ? 'text-neutral-950 underline underline-offset-8' : 'hover:text-neutral-950'
              }`
            }
          >
            Results
          </NavLink>
          {allowLeaderboard && (
            <NavLink
              to="/student/leaderboard"
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 transition-colors ${
                  isActive ? 'text-neutral-950 underline underline-offset-8' : 'hover:text-neutral-950'
                }`
              }
            >
              Leaderboard
            </NavLink>
          )}
          <NavLink
            to="/student/security"
            className={({ isActive }) =>
              `whitespace-nowrap shrink-0 transition-colors ${
                isActive ? 'text-neutral-950 underline underline-offset-8' : 'hover:text-neutral-950'
              }`
            }
          >
            Account
          </NavLink>
        </nav>

        <div className="flex items-center gap-4 shrink-0">
          <span className="hidden md:inline text-xs font-mono text-neutral-500 whitespace-nowrap">
            {studentProfile?.username}
          </span>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="px-3 py-1.5 text-xs font-medium border border-neutral-300 text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
