import { Lightbulb, CircleHelp, CircleCheck, TriangleAlert, Flag } from 'lucide-react';
import { NODE_ICONS } from '../../shared/formatting.mjs';

const icons = { idea: Lightbulb, question: CircleHelp, task: CircleCheck, warning: TriangleAlert, goal: Flag };

export default function NodeIcon({ icon, size = 16 }) {
  const Icon = icons[icon];
  if (!Icon) return null;
  const name = NODE_ICONS.find((choice) => choice.id === icon).label;
  return <span className="node-content-icon" role="img" aria-label={`${name} icon`} title={name}>
    <Icon size={size} aria-hidden="true" />
  </span>;
}
