import React, { useState } from 'react';
import Icon from './Icon.jsx';

const images = {
  'Lomo Saltado Clásico': '1544025162-d76694265947',
  'Risotto de Hongos Silvestres': '1633964913295-ceb43826e7c9',
  'Hamburguesa Angus Pro': '1568901346375-23c9450c58cd',
  'Hamburguesa': '1568901346375-23c9450c58cd',
  'Ensalada César con Pollo': '1546793665-c74683f339c1',
  'Limonada Menta & Jengibre': '1513558161293-cdaf765ed2fd',
  'Cheesecake de Frutos Rojos': '1533134242443-d4fd215305ad',
};

export default function DishThumbnail({ name }) {
  const [failed, setFailed] = useState(null);
  const photo = images[name];
  return <span className="dish-thumbnail">{photo && failed !== photo
    ? <img src={`https://images.unsplash.com/photo-${photo}?w=120&auto=format&fit=crop&q=80`} alt="" loading="lazy" onError={() => setFailed(photo)} />
    : <Icon name="utensils" />}</span>;
}
