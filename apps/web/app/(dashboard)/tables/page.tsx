"use client";

import { useI18n } from "@/lib/i18n/context";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { GuestCodesPanel } from "@/components/tables/guest-codes-panel";
import { TableEditorDialog } from "@/components/tables/table-editor-dialog";
import { TableTile } from "@/components/tables/table-tile";
import { TableRequestsBar } from "@/components/tables/table-requests-bar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BranchNotice } from "@/components/layout/branch-notice";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useMfgSettings } from "@/hooks/use-manufacturing";
import { useCreateFloor, useFloors, type RestaurantTable } from "@/hooks/use-tables";

// Small-restaurant layout: no floors, no drag plan. One hidden floor ("Main")
// holds every table; the page is a plain grid. Staff tap a table for status,
// QR and billing; managers toggle "Edit tables" to add, rename or delete.
export default function TablesPage() {
  const { t: translate } = useI18n();
  const { branchId } = useBranch();
  const mfgSettings = useMfgSettings(branchId);
  const { data: me } = useCurrentUser();
  const canManage = hasPermission(me?.user, "tables.manage");
  const floorsQuery = useFloors(branchId, true);
  const { data: floors } = floorsQuery;
  const { isLoading: branchLoading } = useBranch();
  const isLoading = floorsQuery.isLoading || branchLoading;
  const createFloor = useCreateFloor(branchId);

  const [editMode, setEditMode] = useState(false);
  const [editorTable, setEditorTable] = useState<RestaurantTable | null>(null);
  const [editorFloorId, setEditorFloorId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorKey, setEditorKey] = useState(0);

  const floor = floors?.[0];
  const allTables = floors?.flatMap((f) => f.tables) ?? [];

  const openEditor = (table: RestaurantTable | null, floorId: string) => {
    setEditorTable(table);
    setEditorFloorId(floorId);
    setEditorOpen(true);
    setEditorKey((k) => k + 1);
  };

  const openAddTable = async () => {
    if (floor) {
      openEditor(null, floor.id);
      return;
    }
    const created = (await createFloor.mutateAsync("Main")) as { id?: string };
    if (created?.id) openEditor(null, created.id);
  };

  return (
    <div className="flex flex-col gap-6">
      <TableRequestsBar branchId={branchId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{translate("Tables")}</h1>
          <p className="text-sm text-muted-foreground">
            {editMode
              ? translate("Tap a table to edit it, or add a new one")
              : translate("Live table status — tap a table to open it, see its QR or bill it")}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="h-11 sm:h-8" onClick={() => void openAddTable()} disabled={createFloor.isPending}>
              <Plus className="h-4 w-4" />
              {translate("Add table")}
            </Button>
            {allTables.length > 0 && (
              <Button variant={editMode ? "default" : "outline"} size="sm" className="h-11 sm:h-8" onClick={() => setEditMode((v) => !v)}>
                <Pencil className="h-4 w-4" />
                {editMode ? translate("Done editing") : translate("Edit tables")}
              </Button>
            )}
          </div>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : floorsQuery.isError && !floors ? (
        <QueryError
          error={floorsQuery.error}
          what={translate("the tables")}
          onRetry={() => void floorsQuery.refetch()}
          retrying={floorsQuery.isFetching}
        />
      ) : !branchId ? (
        <BranchNotice />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_320px]">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <a href="/tables/cards" className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted">{translate("Table cards (QR)")}</a>
            </div>
            <Card className="p-3 sm:p-6">
              {allTables.length === 0 ? (
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  <p className="text-sm font-medium text-foreground">{translate("No tables yet")}</p>
                  <p className="text-sm text-muted-foreground">
                    {canManage
                      ? translate("Add your first table — then tap it to open it and get its QR code.")
                      : translate("Ask a manager to add tables.")}
                  </p>
                </div>
              ) : editMode ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {allTables.map((table) => (
                    <button
                      key={table.id}
                      type="button"
                      onClick={() => floor && openEditor(table, floor.id)}
                      className="flex h-24 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-border text-xs font-medium shadow-sm transition-colors hover:border-primary hover:bg-muted"
                    >
                      <span className="text-sm font-semibold">{table.name ?? `T${table.number}`}</span>
                      <span className="text-[11px] opacity-80">{table.capacity} {translate("guests")}</span>
                      <span className="inline-flex items-center gap-1 text-[10px] text-primary">
                        <Pencil className="h-3 w-3" />
                        {translate("Edit")}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {allTables.map((table) => (
                    <div key={table.id} className="relative h-24">
                      <TableTile
                        table={table}
                        allTables={allTables}
                        branchId={branchId}
                        style={{ left: 0, top: 0, width: "100%", height: "100%" }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              <Legend color="bg-success" label={translate("Available")} />
              <Legend color="bg-primary" label={translate("Occupied")} />
              <Legend color="bg-warning" label={translate("Reserved")} />
              <Legend color="bg-muted-foreground" label={translate("Cleaning / out of service")} />
            </div>
          </div>

          {/* Guest codes and the rotating table-screen QR only exist while the restaurant requires table
              sessions. This restaurant orders straight from the permanent table QR, so the panel stays hidden. */}
          {mfgSettings.data?.requireTableSession && (
            <div className="flex flex-col gap-6">
              {!editMode && floors && <GuestCodesPanel branchId={branchId} floors={floors} />}
            </div>
          )}
        </div>
      )}

      {editorFloorId && (
        <TableEditorDialog
          key={editorKey}
          branchId={branchId}
          floorId={editorFloorId}
          table={editorTable}
          open={editorOpen}
          onOpenChange={setEditorOpen}
        />
      )}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      {label}
    </div>
  );
}
