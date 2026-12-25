package com.tracker.repository;

import com.tracker.model.FinancialRecord;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import java.util.List;

public interface FinancialRecordRepository extends JpaRepository<FinancialRecord, Long> {

    @Query("SELECT r FROM FinancialRecord r WHERE YEAR(r.recordDate) = ?1 AND MONTH(r.recordDate) = ?2")
    List<FinancialRecord> findByYearAndMonth(int year, int month);

    @Query("SELECT r FROM FinancialRecord r WHERE YEAR(r.recordDate) = ?1")
    List<FinancialRecord> findByYear(int year);
}