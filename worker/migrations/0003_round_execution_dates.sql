/* 0003 round execution dates by market */
/* Adds execution_date_kr and execution_date_us to rounds so a fresh database keeps the split execution dates */
/* Run once. If the columns already exist, skip this file */
ALTER TABLE rounds ADD COLUMN execution_date_kr TEXT;
ALTER TABLE rounds ADD COLUMN execution_date_us TEXT;
