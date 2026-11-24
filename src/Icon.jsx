import React from 'react';

export default function Icon({ name, regular = false, className = '' }) {
  return <i className={`${regular ? 'fa-regular' : 'fa-solid'} fa-${name} ${className}`} aria-hidden="true" />;
}
