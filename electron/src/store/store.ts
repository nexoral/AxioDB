import { create } from "zustand";

export interface DBInfoState {
  Rootname: string;
  setRootname: (name: string) => void;
}

const DBInfoStore = create<DBInfoState>((set) => ({
  Rootname: "AxioDB",
  setRootname: (name) => set({ Rootname: name }),
}));

export { DBInfoStore };
