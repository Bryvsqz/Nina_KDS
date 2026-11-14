import React from 'react';

export default function LoadingStatus({ children }) {
  return <p className="loading-status" role="status">
    <span className="spinner" aria-hidden="true" />
    {children}
  </p>;
}
