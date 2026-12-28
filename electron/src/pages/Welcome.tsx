import { useState } from "react";
import { motion } from "framer-motion";
import axioLogo from "../assets/AXioDB.png";

const HIGHLIGHTS = [
  { title: "Explore data", description: "Browse databases, collections, and documents in one workspace." },
  { title: "Work with queries", description: "Compose queries, review results, and use aggregation tools." },
  { title: "Monitor the server", description: "Review storage, cache, service health, and runtime metrics." },
  { title: "Manage access", description: "Administer users, roles, and operational permissions." },
];

export interface WelcomeProps {
  onGetStarted: (remember: boolean) => void;
}

const Welcome = ({ onGetStarted }: WelcomeProps) => {
  const [dontShowAgain, setDontShowAgain] = useState(true);

  const handleStart = () => {
    onGetStarted(dontShowAgain);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-5 py-6 sm:px-8 font-sans">
      <div className="flex min-h-full items-center justify-center">
        <motion.main
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="my-auto w-full max-w-3xl rounded-2xl border border-slate-200 bg-white px-6 py-6 shadow-sm sm:px-8 sm:py-7"
        >
          <div className="flex items-center gap-4">
            <img src={axioLogo} alt="AxioDB logo" className="h-12 w-12 rounded-xl border border-slate-200 bg-white object-contain p-1.5" />
            <div>
              <p className="text-sm font-semibold text-brand-700">AxioDB Control</p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Your database workspace</h1>
            </div>
          </div>

          <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600">
            Connect to an AxioDB instance to explore data, run queries, and manage your server from one desktop app.
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {HIGHLIGHTS.map((item) => (
              <section key={item.title} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h2 className="text-sm font-medium text-slate-900">{item.title}</h2>
                <p className="mt-1 text-sm leading-5 text-slate-600">{item.description}</p>
              </section>
            ))}
          </div>

          <div className="mt-5 flex flex-col items-start gap-4 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-center gap-2.5 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={(e) => setDontShowAgain(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <span>Skip this screen next time</span>
            </label>
            <button
              type="button"
              onClick={handleStart}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
            >
              Connect to an instance
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </button>
          </div>
        </motion.main>
      </div>
    </div>
  );
};

export default Welcome;
