import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../notifications/notifications.module';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { GoodsReceiptsService } from './goods-receipts.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PurchaseRequestsService } from './purchase-requests.service';
import { StockService } from './stock.service';
import { SupplierInvoicesService } from './supplier-invoices.service';
import { SupplierQuotationsService } from './supplier-quotations.service';
import { ProcurementController } from './procurement.controller';
import { PriceVarianceService } from './price-variance.service';
import { PurchaseReturnsService } from './purchase-returns.service';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';
import { ProductionService } from './production.service';
import { RecipesService } from './recipes.service';
import { ProductionReportsService } from './production-reports.service';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { ManufacturingService } from './manufacturing.service';
import { StockLocationsService } from './stock-locations.service';
import { StockJournalController } from './stock-journal.controller';
import { StockJournalService } from './stock-journal.service';
import { StockJournalEntriesService } from './stock-journal-entries.service';
import { WasteEntriesService } from './waste-entries.service';
import { WasteService } from './waste.service';
import { StockPurchasesController } from './stock-purchases.controller';
import { StockPurchasesService } from './stock-purchases.service';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [
    InventoryController,
    TransfersController,
    StockJournalController,
    ProcurementController,
    StockPurchasesController,
  ],
  providers: [
    InventoryService,
    PurchaseOrdersService,
    GoodsReceiptsService,
    WasteService,
    StockPurchasesService,
    ProductionService,
    StockJournalService,
    StockJournalEntriesService,
    StockLocationsService,
    ManufacturingService,
    RecipesService,
    ProductionReportsService,
    BranchTimeService,
    WasteEntriesService,
    StockService,
    TransfersService,
    PurchaseRequestsService,
    SupplierQuotationsService,
    SupplierInvoicesService,
    PurchaseReturnsService,
    PriceVarianceService,
    BranchAccessService,
  ],
  exports: [InventoryService],
})
export class InventoryModule {}
