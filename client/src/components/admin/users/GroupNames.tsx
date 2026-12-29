import type { MemberGroup } from '@timepick/shared'

const GROUPS_SHOWN = 2

/** Deux groupes au plus, un par ligne et tronqués, puis « +N » : la ligne garde sa hauteur. La liste entière est dans la fiche. */
export function GroupNames({ groups, all }: { groups: readonly MemberGroup[]; all: string }) {
  if (groups.length === 0) return <span className="text-muted-foreground">{all}</span>
  const hidden = groups.length - GROUPS_SHOWN
  return (
    <div className="text-muted-foreground" title={all}>
      <span className="sr-only">{all}</span>
      {groups.slice(0, GROUPS_SHOWN).map((group, index) => (
        <div key={group.id} aria-hidden="true" className="flex max-w-40 gap-1">
          <span className="truncate">{group.name}</span>
          {index === GROUPS_SHOWN - 1 && hidden > 0 && <span className="shrink-0">+{hidden}</span>}
        </div>
      ))}
    </div>
  )
}
