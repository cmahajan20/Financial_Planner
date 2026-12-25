package com.tracker.repository;

import com.tracker.model.MonthlySalary;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface MonthlySalaryRepository extends JpaRepository<MonthlySalary, Long> {
    Optional<MonthlySalary> findByBudgetYearAndBudgetMonth(int budgetYear, int budgetMonth);
    List<MonthlySalary> findByBudgetYear(int budgetYear);
}