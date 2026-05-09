/* eslint-disable react/prop-types */
import EditBoardDialogContent from "@/components/custom/edit-board-content";
import DeleteBoardDialogContent from "@/components/custom/delete-board-content";
import ClearBoardDialogContent from "@/components/custom/clear-board-content";

import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Dialog } from "../ui/dialog";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { MoreVertical } from "lucide-react";
import { DropdownMenuContent } from "@radix-ui/react-dropdown-menu";

const BoardActions = ({ id, board_name }) => {
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  return (
    <Dialog
      open={isEditDialogOpen || isDeleteDialogOpen || isClearDialogOpen}
      onOpenChange={
        isEditDialogOpen
          ? setIsEditDialogOpen
          : isDeleteDialogOpen
          ? setIsDeleteDialogOpen
          : setIsClearDialogOpen
      }
    >
      {/* drop down menu */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="outline" className="h-8 w-8">
            <MoreVertical className="h-3.5 w-3.5" />
            <span className="sr-only">More</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="mt-3 bg-secondary rounded-sm px-3 py-3 w-[140px]"
        >
          <DropdownMenuItem
            className="cursor-pointer px-3 hover:font-bold"
            onClick={() => setIsEditDialogOpen(true)}
          >
            Edit Board
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer px-3 hover:font-bold"
            onClick={() => setIsClearDialogOpen(true)}
          >
            Clear Board
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer px-3 text-destructive hover:text-destructive hover:font-bold"
            onClick={() => setIsDeleteDialogOpen(true)}
          >
            Delete Board
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* dialog */}
      {isEditDialogOpen ? (
        <EditBoardDialogContent
          id={id}
          board_name={board_name}
          setIsEditDialogOpen={setIsEditDialogOpen}
        />
      ) : isDeleteDialogOpen ? (
        <DeleteBoardDialogContent
          id={id}
          board_name={board_name}
          setIsDeleteDialogOpen={setIsDeleteDialogOpen}
        />
      ) : (
        <ClearBoardDialogContent
          id={id}
          board_name={board_name}
          setIsClearDialogOpen={setIsClearDialogOpen}
        />
      )}
    </Dialog>
  );
};

export default BoardActions;
