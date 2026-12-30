"use client";

export function DeleteSeriesButton() {
  return <button className="text-sm font-medium text-red-600" onClick={(event) => { if (!window.confirm("Delete this series and all its episodes?")) event.preventDefault(); }}>Delete series</button>;
}
